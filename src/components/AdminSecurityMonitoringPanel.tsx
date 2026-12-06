import React, { useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  DatabaseBackup,
  Download,
  KeyRound,
  Lock,
  Monitor,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  UserX,
} from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db, getAuthHeaders } from '../lib/firebase';
import { parseApiJson, parseOptionalApiJson } from '../lib/httpClient';
import {
  BackupSnapshotDoc,
  CustomerAccountDoc,
  LedgerTransactionDoc,
  SecurityEventDoc,
  SystemConfigDoc,
  UserSessionDoc,
  WalletDoc,
} from '../lib/ruknService';
import { QrMatrixSvg } from './QrMatrix';

interface ServerBackupItem {
  backupId: string;
  label: string;
  triggerType: 'MANUAL' | 'SCHEDULED' | 'PRE_UPGRADE';
  encryptionAlg: 'AES-256-GCM';
  checksumSha256: string;
  recordCount: number;
  sizeBytes: number;
  verified: boolean;
  retentionDays: number;
  actorEmail: string;
  createdAtIso: string;
  lastVerifiedAtIso?: string;
  status: 'COMPLETED' | 'VERIFIED' | 'FAILED';
}

interface MonitoringResponse {
  uptimeSec: number;
  memoryRssMb: number;
  heapUsedMb: number;
  cpuLoad1m: number;
  cpuCores: number;
  totalRequests: number;
  errorCount: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  recentErrors: Array<{ path: string; method: string; statusCode: number; atIso: string }>;
  recentSamples: Array<{ path: string; method: string; statusCode: number; latencyMs: number; atIso: string }>;
  vaultEntriesCount: number;
  backupsCount: number;
  bruteForce?: { activeLockouts: number; trackedFailureKeys: number };
}

interface AdminSecurityMonitoringPanelProps {
  adminUid: string;
  adminEmail: string;
  customers: CustomerAccountDoc[];
  wallets: WalletDoc[];
  transactions: LedgerTransactionDoc[];
  securityEvents: SecurityEventDoc[];
  userSessions: UserSessionDoc[];
  backupSnapshots: BackupSnapshotDoc[];
  sysConfig: SystemConfigDoc;
  onRevokeUserSessions: (targetUid: string, label: string) => Promise<void>;
  onNotice: (n: { ok: boolean; msg: string }) => void;
}

export const AdminSecurityMonitoringPanel: React.FC<AdminSecurityMonitoringPanelProps> = ({
  adminUid,
  adminEmail,
  customers,
  wallets,
  transactions,
  securityEvents,
  userSessions,
  backupSnapshots,
  sysConfig,
  onRevokeUserSessions,
  onNotice,
}) => {
  const [monitoring, setMonitoring] = useState<MonitoringResponse | null>(null);
  const [totpStatus, setTotpStatus] = useState<{ enrolled: boolean; enabled: boolean; verifiedAtIso?: string }>({
    enrolled: false,
    enabled: false,
  });
  const [totpSetupBundle, setTotpSetupBundle] = useState<{
    secretBase32: string;
    otpauthUrl: string;
    issuer: string;
  } | null>(null);
  const [totpCodeInput, setTotpCodeInput] = useState('');

  const [serverBackups, setServerBackups] = useState<ServerBackupItem[]>([]);
  const [backupLabel, setBackupLabel] = useState('نسخة احتياطية مشفرة شاملة');
  const [verifyMessage, setVerifyMessage] = useState<string>('');
  const [revokeUidInput, setRevokeUidInput] = useState('');
  const [busy, setBusy] = useState(false);

  const loadLiveTelemetry = async () => {
    try {
      const headers = await getAuthHeaders();
      const [ovRes, mRes, bRes] = await Promise.all([
        fetch('/api/security/overview', { headers }),
        fetch('/api/monitoring/metrics', { headers }),
        fetch('/api/backups', { headers }),
      ]);
      const [ov, mj, bj] = await Promise.all([
        parseOptionalApiJson<{ totpStatus?: unknown }>(ovRes),
        parseOptionalApiJson<MonitoringResponse>(mRes),
        parseOptionalApiJson<{ backups?: ServerBackupItem[] }>(bRes),
      ]);
      if (ov?.totpStatus) setTotpStatus(ov.totpStatus as typeof totpStatus);
      if (mj) setMonitoring(mj);
      if (Array.isArray(bj?.backups)) setServerBackups(bj.backups);
    } catch {
      // ignore transient poll failures
    }
  };

  useEffect(() => {
    loadLiveTelemetry();
  }, []);

  const handleSetup2FA = async () => {
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/security/2fa/setup', { method: 'POST', headers });
      const json = await parseApiJson(res, 'تعذر تهيئة 2FA');
      if (!res.ok) throw new Error(json?.error || 'تعذر تهيئة 2FA');
      setTotpSetupBundle(json);
      onNotice({ ok: true, msg: 'تم توليد مفتاح المصادقة الثنائية TOTP — امسح الرمز وأدخل 6 أرقام لتفعيله' });
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل إعداد 2FA' });
    } finally {
      setBusy(false);
    }
  };

  const handleVerify2FA = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!totpCodeInput.trim()) return;
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/security/2fa/verify', {
        method: 'POST',
        headers,
        body: JSON.stringify({ code: totpCodeInput.trim() }),
      });
      const json = await parseApiJson(res, 'تعذر التحقق من رمز 2FA');
      if (!res.ok) throw new Error(json?.error || 'رمز غير صحيح');
      setTotpStatus({ enrolled: true, enabled: true, verifiedAtIso: json.verifiedAtIso });
      setTotpSetupBundle(null);
      setTotpCodeInput('');
      await setDoc(doc(db, 'security_events', `sec_2fa_${Date.now()}`), {
        eventId: `sec_2fa_${Date.now()}`,
        uid: adminUid,
        actorEmail: adminEmail,
        eventType: 'TWO_FA_ENABLED',
        severity: 'INFO',
        summary: `تفعيل المصادقة الثنائية TOTP بنجاح للمشرف ${adminEmail}`,
        createdAt: serverTimestamp(),
      });
      onNotice({ ok: true, msg: 'تم تفعيل المصادقة الثنائية 2FA للمشرف بنجاح' });
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر التحقق من رمز 2FA' });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateBackup = async () => {
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/backups/create', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          label: backupLabel.trim() || 'نسخة احتياطية مشفرة',
          triggerType: 'MANUAL',
          retentionDays: 90,
          systemConfigSummary: {
            systemName: sysConfig.systemName,
            latestAppVersion: sysConfig.latestAppVersion,
            globalTransfersEnabled: sysConfig.globalTransfersEnabled,
          },
          collectionCounts: {
            customers: customers.length,
            wallets: wallets.length,
            transactions: transactions.length,
          },
          recordsPreview: transactions.slice(0, 20).map((t) => ({
            txId: t.txId,
            ref: t.referenceNumber,
            amountMinor: t.amountMinor,
            currency: t.currency,
            status: t.status,
          })),
        }),
      });
      const json = await parseApiJson(res, 'فشل إنشاء النسخة الاحتياطية');
      if (!res.ok || !json.backup) throw new Error(json?.error || 'فشل إنشاء النسخة الاحتياطية');

      const b: ServerBackupItem = json.backup;
      await setDoc(doc(db, 'backup_snapshots', b.backupId), {
        backupId: b.backupId,
        label: b.label,
        triggerType: b.triggerType,
        encryptionAlg: b.encryptionAlg,
        checksumSha256: b.checksumSha256,
        recordCount: b.recordCount,
        sizeBytes: b.sizeBytes,
        verified: b.verified,
        retentionDays: b.retentionDays,
        actorEmail: b.actorEmail,
        status: b.status,
        createdAt: serverTimestamp(),
      });
      await loadLiveTelemetry();
      onNotice({ ok: true, msg: `تم إنشاء نسخة احتياطية مشفرة AES-256-GCM بنجاح (${b.backupId})` });
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر إنشاء النسخة' });
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyBackup = async (backupId: string) => {
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/backups/verify', {
        method: 'POST',
        headers,
        body: JSON.stringify({ backupId }),
      });
      const json = await parseApiJson(res, 'تعذر فحص النسخة الاحتياطية');
      setVerifyMessage(
        json.ok
          ? `فحص الاستعادة (Dry-Run) سليم 100% — البصمة SHA-256 مطابقة: ${String(json.checksumSha256 || '').slice(0, 16)}...`
          : `فشل فحص النسخة: ${json.error || ''}`
      );
      await loadLiveTelemetry();
    } catch (err) {
      setVerifyMessage(err instanceof Error ? err.message : 'فشل التحقق');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadBackup = async (backupId: string) => {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/backups/${encodeURIComponent(backupId)}/download`, { headers });
      if (!res.ok) {
        const errJson = await parseApiJson(res, 'تعذر تنزيل الملف المشفر').catch((e) => ({
          error: e instanceof Error ? e.message : 'تعذر تنزيل الملف المشفر',
        }));
        throw new Error(errJson?.error || 'تعذر تنزيل الملف المشفر');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${backupId}.rukn.enc`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر تنزيل النسخة' });
    }
  };

  return (
    <div className="space-y-6 animate-rukn-enter">
      {/* KPI Telemetry Bar */}
      <div className="bg-gradient-to-l from-[#172C46] to-[#0F1E32] text-white rounded-2xl p-6 border border-[#C6A66B]/35 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[11px] font-mono-tabular uppercase tracking-[0.2em] text-[#C6A66B] font-bold">
              SECURITY · BACKUPS · REAL-TIME MONITORING
            </div>
            <h2 className="text-xl font-extrabold mt-1">مركز الأمان المتقدم والنسخ الاحتياطي والمراقبة</h2>
          </div>
          <button
            type="button"
            onClick={loadLiveTelemetry}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold"
          >
            <RefreshCw className="w-3.5 h-3.5 text-[#C6A66B]" />
            تحديث القياسات الفورية
          </button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          {[
            { label: 'حالة 2FA للمشرف', val: totpStatus.enabled ? 'مفعّلة (TOTP)' : 'بانتظار التفعيل' },
            { label: 'الطلبات / الأخطاء', val: `${monitoring?.totalRequests ?? 0} / ${monitoring?.errorCount ?? 0}` },
            { label: 'متوسط / P95 كمون', val: `${monitoring?.avgLatencyMs ?? 0} / ${monitoring?.p95LatencyMs ?? 0} ms` },
            { label: 'أقفال التخمين النشطة', val: String(monitoring?.bruteForce?.activeLockouts ?? 0) },
            { label: 'الذاكرة RSS / وقت التشغيل', val: `${monitoring?.memoryRssMb ?? 0}MB · ${monitoring?.uptimeSec ?? 0}s` },
          ].map((k, idx) => (
            <div key={idx} className="rounded-xl bg-white/10 border border-white/10 px-3.5 py-2.5">
              <div className="text-[11px] text-slate-300">{k.label}</div>
              <div className="text-sm font-bold font-mono-tabular text-[#C6A66B] mt-0.5">{k.val}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Admin 2FA TOTP Card */}
      <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#C6A66B]" />
              المصادقة الثنائية للمشرفين (RFC-6238 TOTP)
            </h3>
            <p className="text-xs text-[#172C46]/65 dark:text-slate-400">
              اربط تطبيق Google Authenticator أو Microsoft Authenticator لحماية الحساب الإداري.
            </p>
          </div>
          {!totpSetupBundle && (
            <button
              type="button"
              disabled={busy}
              onClick={handleSetup2FA}
              className="px-4 py-2 rounded-xl bg-[#172C46] text-white text-xs font-bold"
            >
              {totpStatus.enabled ? 'إعادة توليد مفتاح 2FA' : 'تفعيل المصادقة الثنائية 2FA'}
            </button>
          )}
        </div>

        {totpStatus.enabled && !totpSetupBundle && (
          <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>المصادقة الثنائية مفعّلة ومعتمدة لهذا الحساب الإداري ({totpStatus.verifiedAtIso?.slice(0, 10) || 'نشط'}).</span>
          </div>
        )}

        {totpSetupBundle && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#C6A66B]/30">
            <div className="flex flex-col items-center justify-center">
              <QrMatrixSvg value={totpSetupBundle.otpauthUrl} size={130} />
            </div>
            <div className="md:col-span-2 space-y-3 text-xs">
              <div>
                <div className="font-bold">المفتاح السري للإدخال اليدوي (Base32):</div>
                <div className="font-mono-tabular bg-white dark:bg-[#122238] px-3 py-2 rounded-lg mt-1 border border-[#172C46]/10 dark:border-white/10" dir="ltr">
                  {totpSetupBundle.secretBase32}
                </div>
              </div>
              <form onSubmit={handleVerify2FA} className="flex flex-wrap gap-2">
                <input
                  value={totpCodeInput}
                  onChange={(e) => setTotpCodeInput(e.target.value)}
                  placeholder="أدخل رمز 6 أرقام من التطبيق"
                  maxLength={6}
                  className="px-3.5 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] font-mono-tabular"
                  dir="ltr"
                />
                <button
                  type="submit"
                  disabled={busy || totpCodeInput.length < 6}
                  className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-bold disabled:opacity-50"
                >
                  تحقق وتفعيل
                </button>
              </form>
            </div>
          </div>
        )}
      </div>

      {/* Encrypted Backup & Restore Verification */}
      <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold flex items-center gap-2">
              <DatabaseBackup className="w-4 h-4 text-[#C6A66B]" />
              النسخ الاحتياطية المشفرة واختبار الاستعادة (AES-256-GCM)
            </h3>
            <p className="text-xs text-[#172C46]/65 dark:text-slate-400">
              يشمل النسخة المرجعية التلقائية ما قبل التطوير (Pre-Upgrade Baseline) مع التحقق من سلامة البصمة SHA-256.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <input
            value={backupLabel}
            onChange={(e) => setBackupLabel(e.target.value)}
            placeholder="عنوان النسخة الاحتياطية..."
            className="flex-1 min-w-[220px] px-3.5 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
          />
          <button
            type="button"
            disabled={busy}
            onClick={handleCreateBackup}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#172C46] text-white text-xs font-bold disabled:opacity-50"
          >
            <Lock className="w-3.5 h-3.5 text-[#C6A66B]" />
            إنشاء نسخة مشفرة الآن
          </button>
        </div>

        {verifyMessage && (
          <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{verifyMessage}</span>
          </div>
        )}

        <div className="space-y-2.5">
          {serverBackups.map((b) => (
            <div
              key={b.backupId}
              className="p-3.5 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 flex flex-wrap items-center justify-between gap-3 text-xs"
            >
              <div className="space-y-0.5">
                <div className="font-bold flex items-center gap-2">
                  <span>{b.label}</span>
                  {b.triggerType === 'PRE_UPGRADE' && (
                    <span className="px-2 py-0.5 rounded bg-[#C6A66B]/20 text-[#172C46] dark:text-[#C6A66B] text-[10px] font-bold">
                      PRE-UPGRADE BASELINE
                    </span>
                  )}
                </div>
                <div className="font-mono-tabular text-[11px] text-[#172C46]/65 dark:text-slate-400">
                  {b.backupId} · {b.encryptionAlg} · {(b.sizeBytes / 1024).toFixed(1)} KB · SHA256:{b.checksumSha256.slice(0, 12)}... ·{' '}
                  {b.verified ? 'VERIFIED' : b.status}
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleVerifyBackup(b.backupId)}
                  className="px-3 py-1.5 rounded-lg border border-[#172C46]/15 dark:border-white/15 font-semibold"
                >
                  اختبار الاستعادة
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadBackup(b.backupId)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#172C46] text-white font-semibold"
                >
                  <Download className="w-3 h-3 text-[#C6A66B]" />
                  .rukn.enc
                </button>
              </div>
            </div>
          ))}
          {serverBackups.length === 0 && backupSnapshots.length > 0 && (
            <p className="text-xs text-[#172C46]/60 dark:text-slate-400">
              يوجد {backupSnapshots.length} سجل نسخ احتياطي موثق في قاعدة البيانات.
            </p>
          )}
        </div>
      </div>

      {/* Device Sessions & Security Events Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
          <h3 className="text-base font-bold flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-[#C6A66B]" />
            إدارة الجلسات والأجهزة ({userSessions.length})
          </h3>
          <div className="flex gap-2">
            <select
              value={revokeUidInput}
              onChange={(e) => setRevokeUidInput(e.target.value)}
              className="flex-1 px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
            >
              <option value="">اختر عميلاً لإنهاء جميع جلساته...</option>
              {customers.map((c) => (
                <option key={c.uid} value={c.uid}>
                  {c.displayName} ({c.accountNumber})
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!revokeUidInput || busy}
              onClick={async () => {
                const target = customers.find((c) => c.uid === revokeUidInput);
                if (!target) return;
                await onRevokeUserSessions(target.uid, target.displayName);
              }}
              className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-red-600 text-white text-xs font-bold disabled:opacity-45"
            >
              <UserX className="w-3.5 h-3.5" />
              إبطال كافة الأجهزة
            </button>
          </div>
          <div className="max-h-56 overflow-y-auto divide-y divide-[#172C46]/10 dark:divide-white/10 text-xs">
            {userSessions.slice(0, 20).map((s) => (
              <div key={s.sessionId} className="py-2 flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold">{s.deviceLabel}</div>
                  <div className="font-mono-tabular text-[11px] text-[#172C46]/60 dark:text-slate-400">
                    {s.email} · {s.ipMasked || '—'} · v{s.sessionVersion}
                  </div>
                </div>
                <span className={`font-mono-tabular font-bold text-[10px] ${s.status === 'ACTIVE' ? 'text-emerald-600' : 'text-red-600'}`}>
                  {s.status}
                </span>
              </div>
            ))}
            {userSessions.length === 0 && (
              <p className="text-xs text-[#172C46]/60 py-4">ستظهر جلسات الأجهزة المسجلة فور اتصال المستخدمين.</p>
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
          <h3 className="text-base font-bold flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-[#C6A66B]" />
            سجل الأحداث الأمنية ({securityEvents.length})
          </h3>
          <div className="max-h-64 overflow-y-auto divide-y divide-[#172C46]/10 dark:divide-white/10 text-xs">
            {securityEvents.slice(0, 25).map((ev) => (
              <div key={ev.eventId} className="py-2 space-y-0.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-tabular font-bold">{ev.eventType}</span>
                  <span
                    className={`text-[10px] font-mono-tabular font-bold px-2 py-0.5 rounded ${
                      ev.severity === 'CRITICAL' || ev.severity === 'HIGH'
                        ? 'bg-red-500/15 text-red-600'
                        : ev.severity === 'WARN'
                        ? 'bg-amber-500/15 text-amber-600'
                        : 'bg-emerald-500/15 text-emerald-600'
                    }`}
                  >
                    {ev.severity}
                  </span>
                </div>
                <div className="text-[#172C46]/75 dark:text-slate-300">{ev.summary}</div>
              </div>
            ))}
            {securityEvents.length === 0 && (
              <p className="text-xs text-[#172C46]/60 py-4">لا توجد تنبيهات أمنية حرجة مسجلة.</p>
            )}
          </div>
        </div>
      </div>

      {/* Live API Telemetry Samples */}
      <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-3">
        <h3 className="text-sm font-bold flex items-center gap-2">
          <Monitor className="w-4 h-4 text-[#C6A66B]" />
          مراقبة أداء مسارات الخادم المباشرة (CPU Load: {monitoring?.cpuLoad1m ?? 0} / {monitoring?.cpuCores ?? 1} Cores)
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right font-mono-tabular">
            <thead>
              <tr className="border-b border-[#172C46]/10 dark:border-white/10 text-[#172C46]/60 dark:text-slate-400">
                <th className="py-1.5 px-2">Method</th>
                <th className="py-1.5 px-2">Endpoint</th>
                <th className="py-1.5 px-2">Status</th>
                <th className="py-1.5 px-2">Latency</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#172C46]/10 dark:divide-white/10">
              {(monitoring?.recentSamples || []).slice(-12).reverse().map((s, idx) => (
                <tr key={idx}>
                  <td className="py-1.5 px-2 font-bold">{s.method}</td>
                  <td className="py-1.5 px-2" dir="ltr">{s.path}</td>
                  <td className={`py-1.5 px-2 font-bold ${s.statusCode >= 400 ? 'text-red-600' : 'text-emerald-600'}`}>
                    {s.statusCode}
                  </td>
                  <td className="py-1.5 px-2">{s.latencyMs} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
