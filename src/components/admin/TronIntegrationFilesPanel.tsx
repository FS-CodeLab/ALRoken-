import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Download,
  Eye,
  FileCode2,
  GitCompare,
  History,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  UploadCloud,
  X,
  XCircle,
} from 'lucide-react';
import { getAuthHeaders } from '../../lib/firebase';

export type IntegrationFileCategory =
  | 'TRONGRID_CONNECTION'
  | 'TRON_RPC'
  | 'USDT_TRC20_CONTRACT'
  | 'HD_WALLET_XPUB'
  | 'SECURE_SIGNER_HSM_MPC'
  | 'DEPOSIT_MONITOR'
  | 'EXTERNAL_WITHDRAWAL'
  | 'SQL_DATABASE'
  | 'BACKEND_API'
  | 'TESTS_DOCS';

export type IntegrationFileStatus =
  | 'PENDING_SCAN'
  | 'SCANNING'
  | 'SCAN_PASSED'
  | 'SCAN_FAILED'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'REJECTED'
  | 'ARCHIVED';

interface SecurityScanFinding {
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  code: string;
  messageAr: string;
}

interface FileVersion {
  version: number;
  sha256: string;
  sizeBytes: number;
  uploadedBy: string;
  uploadedByEmail: string;
  uploadedAt: string;
  status: IntegrationFileStatus;
  findings: SecurityScanFinding[];
  compatibilitySummaryAr?: string;
  changePlanItems?: string[];
  zipEntries?: string[];
}

interface IntegrationFileRow {
  id: string;
  fileName: string;
  extension: string;
  mimeType: string;
  category: IntegrationFileCategory;
  categoryLabelAr: string;
  currentVersion: number;
  status: IntegrationFileStatus;
  statusLabelAr: string;
  linkState: 'QUARANTINED' | 'READY_TO_LINK' | 'APPROVED_REFERENCE' | 'NOT_LINKED';
  sizeBytes: number;
  sha256: string;
  uploadedBy: string;
  uploadedByEmail: string;
  uploadedAt: string;
  updatedAt: string;
  approvedBy?: string;
  approvedAt?: string;
  rejectionReason?: string;
  versions: FileVersion[];
}

interface AuditLogRow {
  id: string;
  fileId?: string;
  fileName?: string;
  actorEmail: string;
  action: string;
  detailAr: string;
  createdAt: string;
}

interface OverviewResponse {
  ok: boolean;
  maxFileSizeBytes: number;
  allowedExtensions: string[];
  categories: Array<{ code: IntegrationFileCategory; labelAr: string }>;
  files: IntegrationFileRow[];
  auditLogs: AuditLogRow[];
  securityNoticeAr: string;
}

interface CompareResult {
  fileName: string;
  latestVersion: number;
  previousVersion: number | null;
  changed: boolean;
  latestSha256: string;
  previousSha256: string | null;
  sizeDeltaBytes: number;
}

const STATUS_BADGE_MAP: Record<IntegrationFileStatus, { label: string; cls: string }> = {
  PENDING_SCAN: { label: 'بانتظار الفحص', cls: 'bg-slate-100 text-slate-700 border-slate-300' },
  SCANNING: { label: 'قيد الفحص', cls: 'bg-sky-100 text-sky-800 border-sky-300' },
  SCAN_PASSED: { label: 'اجتاز الفحص', cls: 'bg-teal-100 text-teal-800 border-teal-300' },
  SCAN_FAILED: { label: 'فشل الفحص', cls: 'bg-rose-100 text-rose-800 border-rose-300' },
  PENDING_APPROVAL: { label: 'بانتظار الاعتماد', cls: 'bg-amber-100 text-amber-800 border-amber-300' },
  APPROVED: { label: 'معتمد', cls: 'bg-emerald-100 text-emerald-800 border-emerald-300' },
  REJECTED: { label: 'مرفوض', cls: 'bg-red-100 text-red-900 border-red-400' },
  ARCHIVED: { label: 'مؤرشف', cls: 'bg-zinc-100 text-zinc-600 border-zinc-300' },
};

const LINK_STATE_AR: Record<IntegrationFileRow['linkState'], string> = {
  QUARANTINED: 'حجر أمني',
  READY_TO_LINK: 'جاهز للاعتماد المرجعي',
  APPROVED_REFERENCE: 'مرجع معتمد',
  NOT_LINKED: 'غير مرتبط',
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('تعذر قراءة الملف المحدد'));
    reader.readAsDataURL(file);
  });
}

interface TronIntegrationFilesPanelProps {
  onNotice?: (ok: boolean, msg: string) => void;
}

export const TronIntegrationFilesPanel: React.FC<TronIntegrationFilesPanelProps> = ({ onNotice }) => {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<IntegrationFileCategory>('BACKEND_API');
  const [selectedFile, setSelectedFile] = useState<IntegrationFileRow | null>(null);
  const [compareData, setCompareData] = useState<CompareResult | null>(null);
  const [showAudit, setShowAudit] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const notify = useCallback(
    (ok: boolean, msg: string) => {
      if (onNotice) onNotice(ok, msg);
    },
    [onNotice]
  );

  const loadFiles = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/admin/treasury-security/files', { headers });
      const json = (await res.json()) as OverviewResponse & { error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'تعذر تحميل ملفات الربط');
      setData(json);
      setSelectedFile((prev) =>
        prev ? json.files.find((f) => f.id === prev.id) || null : null
      );
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'تعذر تحميل ملفات الربط والتكامل');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

  const handleUploadBatch = async (fileList: FileList | File[]) => {
    const arr = Array.from(fileList);
    if (arr.length === 0) return;
    setUploading(true);
    let successCount = 0;
    const errors: string[] = [];

    try {
      const headers = await getAuthHeaders();
      for (const file of arr) {
        if (file.size > (data?.maxFileSizeBytes ?? 5 * 1024 * 1024)) {
          errors.push(`${file.name}: يتجاوز الحد الأقصى المسموح (5 MB)`);
          continue;
        }
        try {
          const contentBase64 = await fileToBase64(file);
          const res = await fetch('/api/admin/treasury-security/files/upload', {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              fileName: file.name,
              mimeType: file.type || 'application/octet-stream',
              contentBase64,
              category: selectedCategory,
            }),
          });
          const json = (await res.json()) as { ok?: boolean; error?: string };
          if (!res.ok || !json.ok) {
            errors.push(`${file.name}: ${json.error || 'مرفوض أمنياً'}`);
          } else {
            successCount += 1;
          }
        } catch (err) {
          errors.push(`${file.name}: ${err instanceof Error ? err.message : 'فشل الرفع'}`);
        }
      }

      if (successCount > 0) {
        notify(true, `تم رفع ${successCount} ملف(ات) إلى منطقة الحجر الأمني (بانتظار الفحص).`);
      }
      if (errors.length > 0) {
        notify(false, errors.join(' | '));
      }
      await loadFiles();
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const runAction = async (
    fileId: string,
    action: 'scan' | 'approve' | 'reject' | 'archive' | 'rollback',
    body?: Record<string, unknown>
  ) => {
    setBusyId(fileId);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/treasury-security/files/${encodeURIComponent(fileId)}/${action}`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {}),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string; messageAr?: string; file?: IntegrationFileRow };
      if (!res.ok || !json.ok) {
        notify(false, json.error || 'تعذر تنفيذ الإجراء');
      } else {
        notify(true, json.messageAr || 'تم تحديث حالة الملف بنجاح.');
        await loadFiles();
      }
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'حدث خطأ أثناء المعالجة');
    } finally {
      setBusyId(null);
    }
  };

  const handleScanAllPending = async () => {
    const candidates = (data?.files || []).filter(
      (f) => f.status === 'PENDING_SCAN' || f.status === 'SCAN_FAILED'
    );
    if (candidates.length === 0) {
      notify(true, 'لا توجد ملفات بانتظار الفحص حالياً.');
      return;
    }
    for (const f of candidates) {
      await runAction(f.id, 'scan');
    }
  };

  const handleApproveReady = async () => {
    const ready = (data?.files || []).filter(
      (f) => f.status === 'PENDING_APPROVAL' || f.status === 'SCAN_PASSED'
    );
    if (ready.length === 0) {
      notify(false, 'لا توجد ملفات مجتازة للفحص وجاهزة للاعتماد المرجعي.');
      return;
    }
    for (const f of ready) {
      await runAction(f.id, 'approve');
    }
  };

  const handleDownload = async (file: IntegrationFileRow) => {
    setBusyId(file.id);
    try {
      const headers = await getAuthHeaders();
      const tokRes = await fetch(
        `/api/admin/treasury-security/files/${encodeURIComponent(file.id)}/download-token`,
        { method: 'POST', headers }
      );
      const tokJson = (await tokRes.json()) as { ok?: boolean; downloadPath?: string; error?: string };
      if (!tokRes.ok || !tokJson.ok || !tokJson.downloadPath) {
        throw new Error(tokJson.error || 'تعذر إصدار رابط التنزيل المؤقت');
      }
      const dlRes = await fetch(tokJson.downloadPath, { headers });
      if (!dlRes.ok) throw new Error('فشل تنزيل الملف من منطقة الحجر');
      const blob = await dlRes.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.fileName;
      a.click();
      URL.revokeObjectURL(url);
      notify(true, `تم تنزيل ${file.fileName} عبر رابط مؤقت محمي.`);
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'فشل تنزيل الملف');
    } finally {
      setBusyId(null);
    }
  };

  const handleCompare = async (fileId: string) => {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/treasury-security/files/${encodeURIComponent(fileId)}/compare`, {
        headers,
      });
      const json = (await res.json()) as { ok?: boolean; comparison?: CompareResult; error?: string };
      if (!res.ok || !json.ok || !json.comparison) {
        throw new Error(json.error || 'تعذرت مقارنة الإصدارات');
      }
      setCompareData(json.comparison);
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'تعذرت مقارنة الإصدارات');
    }
  };

  return (
    <div
      dir="rtl"
      className="bg-white dark:bg-[#122238] border border-[#172C46]/15 dark:border-white/10 rounded-2xl p-5 shadow-sm space-y-5"
    >
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 border-b border-[#172C46]/10 dark:border-white/10 pb-4">
        <div>
          <div className="text-[11px] font-bold text-[#C6A66B] tracking-wide">
            TRON INTEGRATION FILES &amp; QUARANTINE
          </div>
          <h3 className="text-base font-extrabold text-[#172C46] dark:text-white flex items-center gap-2 mt-0.5">
            <FileCode2 className="w-4 h-4 text-[#C6A66B]" />
            ملفات الربط والتكامل – TRON Integration Files
          </h3>
          <p className="text-[11px] text-[#172C46]/65 dark:text-slate-400 mt-1">
            منطقة حجر أمني معزولة لإدارة وفحص ملفات التكامل قبل الاعتماد المرجعي — لا يُنفذ أي كود أو SQL تلقائياً.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#C6A66B] text-[#0F1E32] text-xs font-extrabold hover:opacity-95 disabled:opacity-50 cursor-pointer"
          >
            {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            + إضافة ملفات الربط
          </button>
          <button
            type="button"
            onClick={() => void handleScanAllPending()}
            disabled={loading || uploading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#172C46] text-white text-xs font-bold hover:bg-[#1f3b5c] disabled:opacity-50 cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4 text-[#C6A66B]" />
            فحص ملفات الربط
          </button>
          <button
            type="button"
            onClick={() => void handleApproveReady()}
            disabled={loading || uploading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-600 text-emerald-700 dark:text-emerald-300 text-xs font-bold hover:bg-emerald-50 dark:hover:bg-emerald-950/30 disabled:opacity-50 cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            اعتماد ملفات الربط
          </button>
          <button
            type="button"
            onClick={() => setShowAudit((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/15 text-[#172C46] dark:text-slate-200 text-xs font-bold cursor-pointer"
          >
            <History className="w-3.5 h-3.5" />
            سجل التدقيق
          </button>
          <button
            type="button"
            onClick={() => void loadFiles()}
            disabled={loading}
            className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] text-[#172C46] dark:text-slate-200 text-xs font-bold cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Explicit security state notice */}
      <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300/80 dark:border-amber-700/60 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-950 dark:text-amber-100">
        <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
        <div className="leading-relaxed">
          {data?.securityNoticeAr ||
            'رفع ملفات الربط أو اعتمادها لا يعني أن الخدمة أصبحت متصلة أو أن السحب أصبح مفعلاً — يظل SIGNER_DISABLED=true وTRON_WITHDRAWALS_ENABLED=false حتى اجتياز جميع بوابات الجاهزية.'}
        </div>
      </div>

      {/* Category selector + Drag-and-Drop Multi-file Upload Zone */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="font-bold text-[#172C46] dark:text-slate-200">تصنيف الملفات المرفوعة:</label>
          <select
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value as IntegrationFileCategory)}
            className="px-3 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-[#172C46] dark:text-white font-semibold"
          >
            {(data?.categories || []).map((c) => (
              <option key={c.code} value={c.code}>
                {c.labelAr}
              </option>
            ))}
          </select>
          <span className="text-[11px] text-[#172C46]/60 dark:text-slate-400">
            الحد الأقصى: 5 MB للملف · الصيغ المسموحة: ZIP, TS, JS, JSON, SQL, ENV.example, MD, TXT
          </span>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".zip,.ts,.js,.json,.sql,.md,.txt,.example"
          className="hidden"
          onChange={(e) => {
            if (e.target.files) void handleUploadBatch(e.target.files);
          }}
        />

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            if (e.dataTransfer.files) void handleUploadBatch(e.dataTransfer.files);
          }}
          onClick={() => fileInputRef.current?.click()}
          className={`rounded-2xl border-2 border-dashed p-8 text-center transition-colors cursor-pointer ${
            dragActive
              ? 'border-[#C6A66B] bg-[#C6A66B]/10'
              : 'border-[#172C46]/20 dark:border-white/15 bg-[#F8F7F3]/70 dark:bg-[#0B1523]/70 hover:border-[#C6A66B]'
          }`}
        >
          <UploadCloud className="w-8 h-8 mx-auto text-[#C6A66B] mb-2" />
          <div className="text-sm font-extrabold text-[#172C46] dark:text-white">
            اسحب وأفلت ملفات الربط هنا أو اضغط لاختيار عدة ملفات
          </div>
          <div className="text-[11px] text-[#172C46]/60 dark:text-slate-400 mt-1">
            تخضع جميع الملفات لفحص تلقائي ضد الملفات التنفيذية وZIP Slip والأسرار المكشوفة وأوامر SQL الخطرة (دون استخراج على القرص أو تنفيذ).
          </div>
        </div>
      </div>

      {/* Uploaded Files Table */}
      <div className="overflow-x-auto">
        {!data || data.files.length === 0 ? (
          <div className="text-xs text-[#172C46]/60 dark:text-slate-400 py-8 text-center bg-[#F8F7F3] dark:bg-[#0B1523] rounded-xl border border-dashed border-[#172C46]/15 dark:border-white/10">
            لا توجد ملفات ربط مرفوعة في منطقة الحجر حتى الآن.
          </div>
        ) : (
          <table className="w-full text-xs text-right border-collapse">
            <thead>
              <tr className="border-b border-[#172C46]/10 dark:border-white/10 text-[#172C46]/65 dark:text-slate-400">
                <th className="py-2.5 px-2">اسم الملف</th>
                <th className="py-2.5 px-2">التصنيف</th>
                <th className="py-2.5 px-2">الإصدار</th>
                <th className="py-2.5 px-2">الحجم</th>
                <th className="py-2.5 px-2">تاريخ الرفع</th>
                <th className="py-2.5 px-2">حالة الفحص</th>
                <th className="py-2.5 px-2">حالة الربط</th>
                <th className="py-2.5 px-2">الرافع</th>
                <th className="py-2.5 px-2">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#172C46]/5 dark:divide-white/5">
              {data.files.map((f) => {
                const st = STATUS_BADGE_MAP[f.status];
                const isBusy = busyId === f.id;
                return (
                  <tr key={f.id} className="hover:bg-[#F8F7F3]/60 dark:hover:bg-white/5">
                    <td className="py-2.5 px-2 font-mono font-bold text-[#172C46] dark:text-white" dir="ltr">
                      {f.fileName}
                    </td>
                    <td className="py-2.5 px-2 text-[#172C46]/80 dark:text-slate-300">{f.categoryLabelAr}</td>
                    <td className="py-2.5 px-2 font-mono font-bold">v{f.currentVersion}</td>
                    <td className="py-2.5 px-2 font-mono">{formatBytes(f.sizeBytes)}</td>
                    <td className="py-2.5 px-2 font-mono text-[11px]">
                      {new Date(f.updatedAt).toLocaleString('ar-EG')}
                    </td>
                    <td className="py-2.5 px-2">
                      <span className={`inline-block px-2 py-0.5 rounded-md border text-[10px] font-bold ${st.cls}`}>
                        {st.label}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 text-[11px] text-[#172C46]/75 dark:text-slate-300">
                      {LINK_STATE_AR[f.linkState]}
                    </td>
                    <td className="py-2.5 px-2 text-[11px] font-mono" dir="ltr">
                      {f.uploadedByEmail}
                    </td>
                    <td className="py-2.5 px-2">
                      <div className="flex flex-wrap items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setSelectedFile(f)}
                          title="تفاصيل وخطة التغيير"
                          className="p-1.5 rounded-lg bg-[#172C46]/10 dark:bg-white/10 hover:bg-[#C6A66B]/30 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {f.status === 'PENDING_SCAN' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void runAction(f.id, 'scan')}
                            title="فحص أمني"
                            className="p-1.5 rounded-lg bg-[#172C46] text-white cursor-pointer"
                          >
                            <ShieldCheck className="w-3.5 h-3.5 text-[#C6A66B]" />
                          </button>
                        )}
                        {(f.status === 'PENDING_APPROVAL' || f.status === 'SCAN_PASSED') && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void runAction(f.id, 'approve')}
                              title="اعتماد مرجعي"
                              className="p-1.5 rounded-lg bg-emerald-600 text-white cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void runAction(f.id, 'reject', { reason: 'رفض يدوي بعد المراجعة' })}
                              title="رفض"
                              className="p-1.5 rounded-lg bg-rose-600 text-white cursor-pointer"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDownload(f)}
                          title="تنزيل مؤقت (HMAC)"
                          className="p-1.5 rounded-lg bg-[#C6A66B]/20 text-[#172C46] dark:text-[#C6A66B] cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        {f.versions.length > 1 && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleCompare(f.id)}
                            title="مقارنة آخر إصدارين"
                            className="p-1.5 rounded-lg bg-sky-100 text-sky-800 cursor-pointer"
                          >
                            <GitCompare className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {f.status !== 'ARCHIVED' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void runAction(f.id, 'archive')}
                            title="أرشفة وإزالة من المعتمد"
                            className="p-1.5 rounded-lg bg-slate-200 dark:bg-white/10 text-slate-700 dark:text-slate-300 cursor-pointer"
                          >
                            <Archive className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Compare Versions Result */}
      {compareData && (
        <div className="rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 p-4 text-xs space-y-1.5">
          <div className="flex items-center justify-between font-bold text-sky-900 dark:text-sky-200">
            <span>
              مقارنة الإصدارات: {compareData.fileName} (v{compareData.latestVersion} مقابل v{compareData.previousVersion ?? '—'})
            </span>
            <button type="button" onClick={() => setCompareData(null)} className="cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="font-mono text-[11px] text-sky-800 dark:text-sky-300">
            الحالة: {compareData.changed ? 'تم تغيير المحتوى' : 'مطابق تماماً'} · فرق الحجم: {compareData.sizeDeltaBytes} بايت
          </div>
          <div className="font-mono text-[10px] text-sky-700/80 dark:text-sky-400 break-all" dir="ltr">
            Latest SHA-256: {compareData.latestSha256}
          </div>
        </div>
      )}

      {/* Details & Change Plan Preview Panel */}
      {selectedFile && (
        <div className="rounded-2xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#C6A66B]/40 p-4 text-xs space-y-3">
          <div className="flex items-center justify-between">
            <div className="font-extrabold text-[#172C46] dark:text-white flex items-center gap-2">
              <FileCode2 className="w-4 h-4 text-[#C6A66B]" />
              تفاصيل الملف: <span className="font-mono" dir="ltr">{selectedFile.fileName}</span> (v{selectedFile.currentVersion})
            </div>
            <button type="button" onClick={() => setSelectedFile(null)} className="cursor-pointer text-slate-500">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <div className="font-bold text-[#172C46] dark:text-slate-200">نتائج الفحص الأمني:</div>
              {selectedFile.versions[0]?.findings?.length ? (
                <ul className="space-y-1">
                  {selectedFile.versions[0].findings.map((fd, idx) => (
                    <li
                      key={`${fd.code}-${idx}`}
                      className={`p-2 rounded-lg border text-[11px] flex items-start gap-1.5 ${
                        fd.severity === 'CRITICAL'
                          ? 'bg-rose-50 border-rose-200 text-rose-800'
                          : fd.severity === 'WARNING'
                            ? 'bg-amber-50 border-amber-200 text-amber-800'
                            : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      }`}
                    >
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>
                        <strong className="font-mono">[{fd.code}]</strong> {fd.messageAr}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="text-[11px] text-slate-500">لم يتم تسجيل ملاحظات أو لم يُفحص الملف بعد.</div>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="font-bold text-[#172C46] dark:text-slate-200">معاينة خطة التغيير (غير تلقائية):</div>
              {selectedFile.versions[0]?.changePlanItems?.length ? (
                <ul className="list-disc pr-4 space-y-1 text-[11px] text-[#172C46]/80 dark:text-slate-300">
                  {selectedFile.versions[0].changePlanItems.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              ) : (
                <div className="text-[11px] text-slate-500">اضغط «فحص ملفات الربط» لتوليد معاينة التوافق.</div>
              )}

              {selectedFile.versions.length > 1 && (
                <div className="pt-2 space-y-1">
                  <div className="font-bold text-[#172C46] dark:text-slate-200">الإصدارات السابقة (Rollback):</div>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedFile.versions.slice(1).map((v) => (
                      <button
                        key={v.version}
                        type="button"
                        disabled={v.status === 'SCAN_FAILED' || v.status === 'REJECTED'}
                        onClick={() => void runAction(selectedFile.id, 'rollback', { targetVersion: v.version })}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-[#122238] border border-[#172C46]/20 text-[11px] font-bold disabled:opacity-40 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        الرجوع إلى v{v.version}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="font-mono text-[10px] text-slate-500 break-all" dir="ltr">
            SHA-256: {selectedFile.sha256}
          </div>
        </div>
      )}

      {/* Audit Log */}
      {showAudit && (
        <div className="border-t border-[#172C46]/10 dark:border-white/10 pt-4 space-y-2">
          <div className="text-xs font-bold text-[#172C46] dark:text-white">
            سجل عمليات ملفات الربط ({data?.auditLogs.length ?? 0})
          </div>
          {!data?.auditLogs.length ? (
            <div className="text-[11px] text-slate-500">لا توجد سجلات تدقيق بعد.</div>
          ) : (
            <div className="max-h-56 overflow-y-auto space-y-1.5 text-[11px]">
              {data.auditLogs.map((log) => (
                <div
                  key={log.id}
                  className="p-2.5 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 flex flex-wrap items-center justify-between gap-2"
                >
                  <div>
                    <span className="font-mono font-bold text-[#C6A66B]">{log.action}</span>
                    {log.fileName ? ` · ${log.fileName}` : ''} — {log.detailAr}
                  </div>
                  <div className="font-mono text-[10px] text-slate-500">
                    {log.actorEmail} · {new Date(log.createdAt).toLocaleString('ar-EG')}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
