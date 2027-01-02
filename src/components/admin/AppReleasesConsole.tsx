import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  GitBranch,
  Lock,
  RefreshCw,
  Rocket,
  ShieldAlert,
  Smartphone,
  Terminal,
} from 'lucide-react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { db, getAuthHeaders } from '../../lib/firebase';
import { parseApiJson } from '../../lib/httpClient';
import {
  CITIZEN_APK_PACKAGE_ID,
  CURRENT_APP_VERSION,
  CURRENT_VERSION_CODE,
  DEFAULT_APP_RELEASE_POLICY,
  bumpAppVersion,
  normalizeHttpsReleaseUrl,
  type AppReleasePolicy,
} from '../../lib/appVersion';
import type { SystemConfigDoc } from '../../lib/ruknService';
import {
  PremiumButton,
  PremiumCard,
  StatusBadge,
} from '../ui/RuknDesignSystem';

interface AppReleasesConsoleProps {
  adminUid: string;
  adminEmail: string;
  sysConfig: SystemConfigDoc;
  onNotice: (notice: { ok: boolean; msg: string }) => void;
}

export const AppReleasesConsole: React.FC<AppReleasesConsoleProps> = ({
  adminUid,
  adminEmail,
  sysConfig,
  onNotice,
}) => {
  const [latestAppVersion, setLatestAppVersion] = useState(
    sysConfig.latestAppVersion || CURRENT_APP_VERSION
  );
  const [minAppVersion, setMinAppVersion] = useState(
    sysConfig.minAppVersion || CURRENT_APP_VERSION
  );
  const [latestVersionCode, setLatestVersionCode] = useState(
    String(sysConfig.latestVersionCode || CURRENT_VERSION_CODE)
  );
  const [minVersionCode, setMinVersionCode] = useState(
    String(sysConfig.minVersionCode || CURRENT_VERSION_CODE)
  );
  const [forceUpdateEnabled, setForceUpdateEnabled] = useState(
    sysConfig.forceUpdateEnabled !== false
  );
  const [githubRepoUrl, setGithubRepoUrl] = useState(
    sysConfig.githubRepoUrl || DEFAULT_APP_RELEASE_POLICY.githubRepoUrl
  );
  const [githubReleaseTag, setGithubReleaseTag] = useState(
    sysConfig.githubReleaseTag || DEFAULT_APP_RELEASE_POLICY.githubReleaseTag
  );
  const [apkDownloadUrl, setApkDownloadUrl] = useState(
    sysConfig.apkDownloadUrl || DEFAULT_APP_RELEASE_POLICY.apkDownloadUrl
  );
  const [apkSha256, setApkSha256] = useState(sysConfig.apkSha256 || '');
  const [releaseNotesAr, setReleaseNotesAr] = useState(
    sysConfig.releaseNotesAr || DEFAULT_APP_RELEASE_POLICY.releaseNotesAr || ''
  );
  const [releaseNotesEn, setReleaseNotesEn] = useState(
    sysConfig.releaseNotesEn || DEFAULT_APP_RELEASE_POLICY.releaseNotesEn || ''
  );

  const [saving, setSaving] = useState(false);
  const [loadingServer, setLoadingServer] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const syncFromServer = async () => {
    setLoadingServer(true);
    try {
      const res = await fetch('/api/app/version', { cache: 'no-store' });
      const data = await parseApiJson<Partial<AppReleasePolicy> & { ok?: boolean }>(
        res,
        'تعذر جلب سياسة الإصدارات من الخادم'
      );
      if (res.ok && data.latestAppVersion) {
        setLatestAppVersion(data.latestAppVersion);
        setMinAppVersion(data.minAppVersion || data.latestAppVersion);
        setLatestVersionCode(String(data.latestVersionCode || CURRENT_VERSION_CODE));
        setMinVersionCode(String(data.minVersionCode || CURRENT_VERSION_CODE));
        setForceUpdateEnabled(data.forceUpdateEnabled !== false);
        if (data.githubRepoUrl) setGithubRepoUrl(data.githubRepoUrl);
        if (data.githubReleaseTag) setGithubReleaseTag(data.githubReleaseTag);
        if (data.apkDownloadUrl) setApkDownloadUrl(data.apkDownloadUrl);
        if (data.apkSha256) setApkSha256(data.apkSha256);
        if (data.releaseNotesAr) setReleaseNotesAr(data.releaseNotesAr);
        if (data.releaseNotesEn) setReleaseNotesEn(data.releaseNotesEn);
      }
    } catch {
      // Fall back to Firestore sysConfig cleanly
    } finally {
      setLoadingServer(false);
    }
  };

  useEffect(() => {
    void syncFromServer();
  }, []);

  const handleQuickBump = (kind: 'patch' | 'minor' | 'major') => {
    const nextVer = bumpAppVersion(latestAppVersion, kind);
    const nextCode = (parseInt(latestVersionCode, 10) || CURRENT_VERSION_CODE) + 1;
    setLatestAppVersion(nextVer);
    setLatestVersionCode(String(nextCode));
    setGithubReleaseTag(`v${nextVer}`);
    const repoClean = (githubRepoUrl || DEFAULT_APP_RELEASE_POLICY.githubRepoUrl).replace(/\/+$/, '');
    setApkDownloadUrl(`${repoClean}/releases/download/v${nextVer}/AL-RUKN-Citizen-v${nextVer}.apk`);
  };

  const handlePublishPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    const lCode = Math.trunc(Number(latestVersionCode));
    const mCode = Math.trunc(Number(minVersionCode));

    if (!/^[0-9]+(\.[0-9]+){1,3}$/.test(latestAppVersion.trim()) || !/^[0-9]+(\.[0-9]+){1,3}$/.test(minAppVersion.trim())) {
      onNotice({ ok: false, msg: 'صيغة رقم الإصدار غير صالحة (مثال: 2026.2.1)' });
      return;
    }
    if (!Number.isFinite(lCode) || lCode < 1 || !Number.isFinite(mCode) || mCode < 1 || mCode > lCode) {
      onNotice({ ok: false, msg: 'رقم البناء غير صالح: يجب أن يكون minVersionCode <= latestVersionCode' });
      return;
    }

    const cleanRepo = normalizeHttpsReleaseUrl(githubRepoUrl);
    const cleanApk = normalizeHttpsReleaseUrl(apkDownloadUrl);
    if (!cleanRepo || !cleanApk) {
      onNotice({ ok: false, msg: 'يجب أن يبدأ رابط مستودع GitHub ورابط تحميل APK بـ https://' });
      return;
    }

    setSaving(true);
    try {
      const headers = await getAuthHeaders();
      const apiRes = await fetch('/api/admin/app/version', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          latestAppVersion: latestAppVersion.trim(),
          minAppVersion: minAppVersion.trim(),
          latestVersionCode: lCode,
          minVersionCode: mCode,
          forceUpdateEnabled,
          githubRepoUrl: cleanRepo,
          githubReleaseTag: githubReleaseTag.trim() || `v${latestAppVersion.trim()}`,
          apkDownloadUrl: cleanApk,
          apkSha256: apkSha256.trim() || undefined,
          releaseNotesAr: releaseNotesAr.trim(),
          releaseNotesEn: releaseNotesEn.trim(),
        }),
      });
      const apiData = await parseApiJson<{ ok?: boolean; error?: string }>(
        apiRes,
        'فشل تحديث سياسة الإصدارات على الخادم'
      );
      if (!apiRes.ok || !apiData.ok) {
        throw new Error(apiData.error || 'فشل تحديث سياسة الإصدارات على الخادم');
      }

      await updateDoc(doc(db, 'system_config', 'global'), {
        latestAppVersion: latestAppVersion.trim(),
        minAppVersion: minAppVersion.trim(),
        latestVersionCode: lCode,
        minVersionCode: mCode,
        forceUpdateEnabled,
        githubRepoUrl: cleanRepo,
        githubReleaseTag: githubReleaseTag.trim() || `v${latestAppVersion.trim()}`,
        apkDownloadUrl: cleanApk,
        ...(apkSha256.trim() ? { apkSha256: apkSha256.trim() } : {}),
        releaseNotesAr: releaseNotesAr.trim().slice(0, 600),
        releaseNotesEn: releaseNotesEn.trim().slice(0, 600),
        updatedBy: adminEmail,
        updatedAt: serverTimestamp(),
      });

      const logId = `log_rel_${Date.now()}`;
      await setDoc(doc(db, 'audit_logs', logId), {
        logId,
        actorUid: adminUid,
        actorEmail: adminEmail,
        actorRole: 'SUPER_ADMIN',
        action: 'CITIZEN_APP_RELEASE_PUBLISHED',
        targetType: 'SYSTEM_CONFIG',
        targetId: 'global',
        reason: `v${latestAppVersion.trim()} (code ${lCode}) · min v${minAppVersion.trim()} (code ${mCode})`,
        outcome: 'SUCCESS',
        createdAt: serverTimestamp(),
      });

      onNotice({
        ok: true,
        msg: `تم اعتماد سياسة الإصدار v${latestAppVersion.trim()} (Build #${lCode}) وتطبيقها فوراً على الخادم وFirestore`,
      });
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر حفظ سياسة الإصدارات' });
    } finally {
      setSaving(false);
    }
  };

  const copyCommand = (id: string, cmd: string) => {
    navigator.clipboard?.writeText(cmd);
    setCopiedCmd(id);
    window.setTimeout(() => setCopiedCmd(null), 2000);
  };

  const tagCommand = `git tag v${latestAppVersion.trim()} && git push origin main --tags`;
  const capApkCommand = `npm run build:citizen-apk && npx cap sync android && cd android && ./gradlew assembleRelease`;

  return (
    <div className="space-y-6 animate-rukn-enter">
      {/* Hero Banner */}
      <PremiumCard tone="navy" padding="lg">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 text-xs font-bold text-[#D8BD82]">
              <Smartphone className="w-4 h-4" />
              <span>ANDROID APK & OTA RELEASE CONTROL CENTER</span>
            </div>
            <h2 className="text-xl font-extrabold text-white">
              إدارة إصدارات تطبيق المواطن (Android APK) والتحديثات الإلزامية
            </h2>
            <p className="text-xs text-white/75 max-w-2xl leading-relaxed">
              حزمة التطبيق: <span className="font-mono-tabular text-[#D8BD82]" dir="ltr">{CITIZEN_APK_PACKAGE_ID}</span> ·
              أي تحديث في تطبيق المواطن يتطلب إصداراً رسمياً جديداً وإلزام المستخدم بالتحديث عند رفع الحد الأدنى.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <StatusBadge
              tone="gold"
              label={`Current Build v${CURRENT_APP_VERSION} (#${CURRENT_VERSION_CODE})`}
            />
            <PremiumButton
              variant="outline"
              size="sm"
              loading={loadingServer}
              onClick={syncFromServer}
              className="!text-white !border-white/25 hover:!bg-white/10"
              icon={<RefreshCw className="w-3.5 h-3.5" />}
            >
              مزامنة الخادم
            </PremiumButton>
          </div>
        </div>
      </PremiumCard>

      {/* Main Version Form */}
      <PremiumCard padding="lg">
        <form onSubmit={handlePublishPolicy} className="space-y-5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E2DFD5] dark:border-white/10">
            <div>
              <h3 className="text-sm font-extrabold text-[#172C46] dark:text-white">
                سياسة الإصدار النشطة وإلزامية التحديث
              </h3>
              <p className="text-[11px] text-[#172C46]/65 dark:text-slate-400">
                يتم فرض التحديث مباشرة في `AppUpdateGate` وPWA OTA عند إيداع القيم أدناه.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <PremiumButton variant="secondary" size="sm" onClick={() => handleQuickBump('patch')}>
                + Patch
              </PremiumButton>
              <PremiumButton variant="secondary" size="sm" onClick={() => handleQuickBump('minor')}>
                + Minor
              </PremiumButton>
              <PremiumButton variant="secondary" size="sm" onClick={() => handleQuickBump('major')}>
                + Major
              </PremiumButton>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block font-bold mb-1">أحدث إصدار (Latest Version)</label>
              <input
                required
                dir="ltr"
                value={latestAppVersion}
                onChange={(e) => setLatestAppVersion(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#091321] font-mono-tabular font-bold"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">رقم البناء الأحدث (versionCode)</label>
              <input
                required
                type="number"
                min={1}
                dir="ltr"
                value={latestVersionCode}
                onChange={(e) => setLatestVersionCode(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#091321] font-mono-tabular font-bold"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">الحد الأدنى المسموح (Min Version)</label>
              <input
                required
                dir="ltr"
                value={minAppVersion}
                onChange={(e) => setMinAppVersion(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#091321] font-mono-tabular font-bold"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">أدنى رقم بناء مسموح (minVersionCode)</label>
              <input
                required
                type="number"
                min={1}
                dir="ltr"
                value={minVersionCode}
                onChange={(e) => setMinVersionCode(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#091321] font-mono-tabular font-bold"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block font-bold mb-1">مستودع GitHub الرسمي</label>
              <input
                required
                dir="ltr"
                value={githubRepoUrl}
                onChange={(e) => setGithubRepoUrl(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#091321] font-mono-tabular"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">وسم الإصدار (GitHub Release Tag)</label>
              <input
                required
                dir="ltr"
                value={githubReleaseTag}
                onChange={(e) => setGithubReleaseTag(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#091321] font-mono-tabular"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">بصمة التحقق APK SHA-256 (اختياري)</label>
              <input
                dir="ltr"
                value={apkSha256}
                onChange={(e) => setApkSha256(e.target.value)}
                placeholder="e3b0c44298fc1c149afbf4c8996fb924..."
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#091321] font-mono-tabular"
              />
            </div>
          </div>

          <div>
            <label className="block font-bold mb-1">رابط تنزيل APK المباشر (GitHub Releases Direct URL)</label>
            <div className="flex flex-wrap gap-2">
              <input
                required
                dir="ltr"
                value={apkDownloadUrl}
                onChange={(e) => setApkDownloadUrl(e.target.value)}
                className="flex-1 min-w-[240px] px-3 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#091321] font-mono-tabular"
              />
              {normalizeHttpsReleaseUrl(apkDownloadUrl) && (
                <a
                  href={normalizeHttpsReleaseUrl(apkDownloadUrl)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#C6A66B]/40 font-bold text-[#172C46] dark:text-[#D8BD82] hover:bg-[#C6A66B]/10"
                >
                  <Download className="w-3.5 h-3.5" />
                  معاينة الرابط
                </a>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block font-bold mb-1">ملاحظات الإصدار (بالعربية)</label>
              <textarea
                rows={2}
                value={releaseNotesAr}
                onChange={(e) => setReleaseNotesAr(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#091321]"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">Release Notes (English)</label>
              <textarea
                rows={2}
                dir="ltr"
                value={releaseNotesEn}
                onChange={(e) => setReleaseNotesEn(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#091321]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-[#E2DFD5] dark:border-white/10">
            <label className="inline-flex items-center gap-2.5 cursor-pointer font-bold">
              <input
                type="checkbox"
                checked={forceUpdateEnabled}
                onChange={(e) => setForceUpdateEnabled(e.target.checked)}
                className="w-4 h-4 rounded border-[#C6A66B]"
              />
              <span className="inline-flex items-center gap-1.5 text-[#172C46] dark:text-[#F8F7F3]">
                {forceUpdateEnabled ? (
                  <Lock className="w-3.5 h-3.5 text-[#D64C55]" />
                ) : (
                  <ShieldAlert className="w-3.5 h-3.5 text-[#D69A35]" />
                )}
                تفعيل التحديث الإلزامي (حجب النسخ الأقدم من {minAppVersion} / Build #{minVersionCode})
              </span>
            </label>

            <PremiumButton
              type="submit"
              variant="gold"
              size="md"
              loading={saving}
              icon={<Rocket className="w-4 h-4" />}
            >
              اعتماد ونشر سياسة الإصدار الآن
            </PremiumButton>
          </div>
        </form>
      </PremiumCard>

      {/* GitHub & Capacitor CLI Helper Commands */}
      <PremiumCard tone="subtle" padding="md" className="space-y-3 text-xs">
        <div className="flex items-center gap-2 font-extrabold text-[#172C46] dark:text-[#D8BD82]">
          <Terminal className="w-4 h-4" />
          <span>أوامر النشر السريع عبر GitHub Actions وCapacitor Android</span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="rounded-xl bg-[#0F1E32] text-white p-3.5 space-y-2 border border-[#C6A66B]/25">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#D8BD82]">
                <GitBranch className="w-3.5 h-3.5" />
                إطلاق إصدار GitHub Release + APK تلقائياً
              </span>
              <button
                type="button"
                onClick={() => copyCommand('tag', tagCommand)}
                className="inline-flex items-center gap-1 text-[11px] text-white/80 hover:text-white"
              >
                {copiedCmd === 'tag' ? <Check className="w-3.5 h-3.5 text-[#4ED29F]" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedCmd === 'tag' ? 'تم النسخ' : 'نسخ'}
              </button>
            </div>
            <pre className="text-[11px] font-mono-tabular overflow-x-auto text-white/90" dir="ltr">
              {tagCommand}
            </pre>
          </div>

          <div className="rounded-xl bg-[#0F1E32] text-white p-3.5 space-y-2 border border-[#C6A66B]/25">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#D8BD82]">
                <Smartphone className="w-3.5 h-3.5" />
                بناء وتوقيع APK محلياً (Node 24 + JDK 21)
              </span>
              <button
                type="button"
                onClick={() => copyCommand('apk', capApkCommand)}
                className="inline-flex items-center gap-1 text-[11px] text-white/80 hover:text-white"
              >
                {copiedCmd === 'apk' ? <Check className="w-3.5 h-3.5 text-[#4ED29F]" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedCmd === 'apk' ? 'تم النسخ' : 'نسخ'}
              </button>
            </div>
            <pre className="text-[11px] font-mono-tabular overflow-x-auto text-white/90" dir="ltr">
              {capApkCommand}
            </pre>
          </div>
        </div>
      </PremiumCard>
    </div>
  );
};
