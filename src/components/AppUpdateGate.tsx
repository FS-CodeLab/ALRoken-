import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  ShieldAlert,
  Smartphone,
} from 'lucide-react';
import {
  AppReleasePolicy,
  CITIZEN_APK_PACKAGE_ID,
  CURRENT_APP_VERSION,
  CURRENT_VERSION_CODE,
  DEFAULT_APP_RELEASE_POLICY,
  evaluateAppVersionPolicy,
  normalizeHttpsReleaseUrl,
} from '../lib/appVersion';
import { parseOptionalApiJson } from '../lib/httpClient';
import type { SystemConfigDoc } from '../lib/ruknService';

interface AppUpdateGateProps {
  sysConfig: SystemConfigDoc | null | undefined;
  lang: 'ar' | 'en';
  children: React.ReactNode;
}

export const AppUpdateGate: React.FC<AppUpdateGateProps> = ({
  sysConfig,
  lang,
  children,
}) => {
  const [serverPolicy, setServerPolicy] = useState<Partial<AppReleasePolicy> | null>(null);
  const [checking, setChecking] = useState(false);
  const [dismissedOptional, setDismissedOptional] = useState(false);

  const checkServerVersion = useCallback(async () => {
    setChecking(true);
    try {
      const res = await fetch('/api/app/version', { cache: 'no-store' });
      const data = await parseOptionalApiJson<Partial<AppReleasePolicy>>(res);
      if (data && typeof data.latestAppVersion === 'string') {
        setServerPolicy(data);
      }
    } catch {
      // Offline or local-only fallback uses Firestore sysConfig / embedded defaults
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    checkServerVersion();
  }, [checkServerVersion]);

  const effectivePolicy: AppReleasePolicy = useMemo(() => {
    const sc = sysConfig as (SystemConfigDoc & Partial<AppReleasePolicy>) | null | undefined;
    const latestAppVersion =
      (sc?.latestAppVersion && sc.latestAppVersion.trim()) ||
      serverPolicy?.latestAppVersion ||
      DEFAULT_APP_RELEASE_POLICY.latestAppVersion;
    const minAppVersion =
      (sc?.minAppVersion && sc.minAppVersion.trim()) ||
      serverPolicy?.minAppVersion ||
      DEFAULT_APP_RELEASE_POLICY.minAppVersion;
    const latestVersionCode =
      typeof sc?.latestVersionCode === 'number'
        ? sc.latestVersionCode
        : serverPolicy?.latestVersionCode ?? DEFAULT_APP_RELEASE_POLICY.latestVersionCode;
    const minVersionCode =
      typeof sc?.minVersionCode === 'number'
        ? sc.minVersionCode
        : serverPolicy?.minVersionCode ?? DEFAULT_APP_RELEASE_POLICY.minVersionCode;
    const forceUpdateEnabled =
      typeof sc?.forceUpdateEnabled === 'boolean'
        ? sc.forceUpdateEnabled
        : serverPolicy?.forceUpdateEnabled ?? true;
    const githubRepoUrl =
      normalizeHttpsReleaseUrl(sc?.githubRepoUrl || serverPolicy?.githubRepoUrl || '') ||
      DEFAULT_APP_RELEASE_POLICY.githubRepoUrl;
    const githubReleaseTag =
      (sc?.githubReleaseTag || serverPolicy?.githubReleaseTag || `v${latestAppVersion}`).trim();
    const apkDownloadUrl =
      normalizeHttpsReleaseUrl(sc?.apkDownloadUrl || serverPolicy?.apkDownloadUrl || '') ||
      `${githubRepoUrl.replace(/\/+$/, '')}/releases/tag/${encodeURIComponent(githubReleaseTag)}`;

    return {
      latestAppVersion,
      minAppVersion,
      latestVersionCode,
      minVersionCode,
      forceUpdateEnabled,
      githubRepoUrl,
      githubReleaseTag,
      apkDownloadUrl,
      apkSha256: (sc?.apkSha256 || serverPolicy?.apkSha256 || '').trim() || undefined,
      releaseNotesAr:
        (sc?.releaseNotesAr || serverPolicy?.releaseNotesAr || '').trim() ||
        DEFAULT_APP_RELEASE_POLICY.releaseNotesAr,
      releaseNotesEn:
        (sc?.releaseNotesEn || serverPolicy?.releaseNotesEn || '').trim() ||
        DEFAULT_APP_RELEASE_POLICY.releaseNotesEn,
    };
  }, [sysConfig, serverPolicy]);

  const evaluation = useMemo(
    () => evaluateAppVersionPolicy(effectivePolicy, CURRENT_APP_VERSION, CURRENT_VERSION_CODE),
    [effectivePolicy]
  );

  const isAr = lang === 'ar';

  if (evaluation.mandatoryUpdateRequired) {
    return (
      <div className="max-w-xl mx-auto my-10 px-4 animate-rukn-enter">
        <div className="rounded-3xl bg-white dark:bg-[#0F1E32] border-2 border-[#C6A66B]/60 shadow-2xl overflow-hidden">
          <div className="bg-gradient-to-l from-[#172C46] to-[#0F1E32] p-6 text-white flex items-center justify-between gap-4 border-b border-[#C6A66B]/30">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-[#C6A66B]/20 border border-[#C6A66B]/50 flex items-center justify-center">
                <ShieldAlert className="w-6 h-6 text-[#D8BD82]" />
              </div>
              <div>
                <div className="text-[11px] font-mono-tabular text-[#D8BD82] uppercase tracking-wider">
                  {CITIZEN_APK_PACKAGE_ID}
                </div>
                <h2 className="text-lg font-extrabold">
                  {isAr ? 'تحديث التطبيق إلزامي للمتابعة' : 'Mandatory App Update Required'}
                </h2>
              </div>
            </div>
            <Smartphone className="w-7 h-7 text-[#C6A66B] shrink-0" />
          </div>

          <div className="p-6 space-y-5">
            <p className="text-sm text-[#172C46]/80 dark:text-slate-200 leading-relaxed">
              {isAr
                ? 'تم إصدار تحديث أمني وتشغيلي إلزامي لتطبيق المواطن. لضمان حماية حسابك وعملياتك المالية، يرجى تثبيت أحدث إصدار APK من مستودع GitHub الرسمي قبل المتابعة.'
                : 'A mandatory security and platform release has been published for the Citizen Wallet app. Please download and install the latest verified APK from GitHub Releases to continue.'}
            </p>

            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="p-3 rounded-2xl bg-[#F8F7F3] dark:bg-[#091321] border border-[#E2DFD5] dark:border-white/10">
                <div className="text-[11px] text-[#718096] dark:text-slate-400">
                  {isAr ? 'الإصدار المثبّت' : 'Installed'}
                </div>
                <div className="text-sm font-extrabold font-mono-tabular text-[#D64C55] mt-1">
                  v{evaluation.currentVersion}
                </div>
                <div className="text-[10px] font-mono-tabular text-[#718096]">
                  Build {evaluation.currentVersionCode}
                </div>
              </div>
              <div className="p-3 rounded-2xl bg-[#F8F7F3] dark:bg-[#091321] border border-[#E2DFD5] dark:border-white/10">
                <div className="text-[11px] text-[#718096] dark:text-slate-400">
                  {isAr ? 'الحد الأدنى' : 'Minimum'}
                </div>
                <div className="text-sm font-extrabold font-mono-tabular text-[#D69A35] mt-1">
                  v{evaluation.minVersion}
                </div>
                <div className="text-[10px] font-mono-tabular text-[#718096]">
                  Build {evaluation.minVersionCode}
                </div>
              </div>
              <div className="p-3 rounded-2xl bg-[#16865D]/10 border border-[#16865D]/30">
                <div className="text-[11px] text-[#16865D] dark:text-emerald-300">
                  {isAr ? 'أحدث إصدار' : 'Latest'}
                </div>
                <div className="text-sm font-extrabold font-mono-tabular text-[#16865D] dark:text-emerald-300 mt-1">
                  v{evaluation.latestVersion}
                </div>
                <div className="text-[10px] font-mono-tabular text-[#16865D]/80 dark:text-emerald-300/80">
                  Build {evaluation.latestVersionCode}
                </div>
              </div>
            </div>

            {(effectivePolicy.releaseNotesAr || effectivePolicy.releaseNotesEn) && (
              <div className="p-4 rounded-2xl bg-[#F8F7F3] dark:bg-[#091321] border border-[#C6A66B]/25 text-xs space-y-1">
                <div className="font-bold text-[#172C46] dark:text-[#D8BD82]">
                  {isAr
                    ? `ملاحظات الإصدار (${effectivePolicy.githubReleaseTag})`
                    : `Release Notes (${effectivePolicy.githubReleaseTag})`}
                </div>
                <p className="text-[#172C46]/75 dark:text-slate-300 leading-relaxed">
                  {isAr ? effectivePolicy.releaseNotesAr : effectivePolicy.releaseNotesEn}
                </p>
              </div>
            )}

            {effectivePolicy.apkSha256 && (
              <div className="p-3 rounded-xl bg-[#091321]/5 dark:bg-white/5 border border-[#172C46]/10 dark:border-white/10 text-[11px]">
                <span className="font-bold text-[#718096] dark:text-slate-400">SHA-256: </span>
                <span className="font-mono-tabular break-all text-[#172C46] dark:text-slate-200">
                  {effectivePolicy.apkSha256}
                </span>
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-3 pt-1">
              <a
                href={effectivePolicy.apkDownloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#172C46] dark:bg-[#C6A66B] text-white dark:text-[#091321] text-sm font-extrabold hover:opacity-95 transition-opacity shadow-md"
              >
                <ArrowDownToLine className="w-4 h-4" />
                {isAr ? 'تحميل ملف APK من GitHub' : 'Download APK from GitHub'}
                <ExternalLink className="w-3.5 h-3.5 opacity-80" />
              </a>
              <button
                type="button"
                onClick={checkServerVersion}
                disabled={checking}
                className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-[#172C46]/20 dark:border-[#C6A66B]/30 text-xs font-bold hover:border-[#C6A66B] transition-colors"
              >
                <RefreshCw className={`w-4 h-4 ${checking ? 'animate-spin' : ''}`} />
                {isAr ? 'تحديث الحالة' : 'Re-check'}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      {evaluation.updateAvailable && !dismissedOptional && (
        <div className="max-w-7xl mx-auto px-4 md:px-6 pt-3 no-print">
          <div className="rounded-2xl bg-gradient-to-l from-[#172C46] to-[#0F1E32] text-white px-4 py-3 border border-[#C6A66B]/40 flex flex-wrap items-center justify-between gap-3 shadow-md">
            <div className="flex items-center gap-3 text-xs">
              <AlertTriangle className="w-4 h-4 text-[#D8BD82] shrink-0" />
              <div>
                <span className="font-bold text-[#D8BD82]">
                  {isAr
                    ? `يتوفر إصدار جديد لتطبيق المواطن v${evaluation.latestVersion}`
                    : `New Citizen APK release available: v${evaluation.latestVersion}`}
                </span>
                <span className="mx-2 opacity-50">|</span>
                <span className="opacity-85">
                  {isAr
                    ? `إصدارك الحالي v${evaluation.currentVersion} (Build ${evaluation.currentVersionCode})`
                    : `Current v${evaluation.currentVersion} (Build ${evaluation.currentVersionCode})`}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <a
                href={effectivePolicy.apkDownloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C6A66B] text-[#091321] text-xs font-extrabold hover:opacity-95"
              >
                <ArrowDownToLine className="w-3.5 h-3.5" />
                {isAr ? 'تحميل APK' : 'Download APK'}
              </a>
              <button
                type="button"
                onClick={() => setDismissedOptional(true)}
                className="px-2.5 py-1.5 rounded-lg border border-white/20 text-[11px] font-semibold hover:bg-white/10"
              >
                {isAr ? 'لاحقاً' : 'Later'}
              </button>
            </div>
          </div>
        </div>
      )}

      {children}

      {/* Running Version Footer Strip */}
      <div className="max-w-7xl mx-auto px-4 md:px-6 py-4 no-print">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#718096] dark:text-slate-400 border-t border-[#E2DFD5] dark:border-white/10 pt-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-[#16865D]" />
            <span className="font-mono-tabular font-semibold">
              {CITIZEN_APK_PACKAGE_ID} · v{evaluation.currentVersion} (Build {evaluation.currentVersionCode})
            </span>
          </div>
          <div className="flex items-center gap-3">
            <a
              href={effectivePolicy.apkDownloadUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-[#172C46] dark:hover:text-[#D8BD82] font-semibold inline-flex items-center gap-1"
            >
              <Smartphone className="w-3.5 h-3.5 text-[#C6A66B]" />
              {isAr ? 'إصدارات Android APK (GitHub)' : 'Android APK Releases (GitHub)'}
            </a>
            <button
              type="button"
              onClick={checkServerVersion}
              disabled={checking}
              className="hover:text-[#172C46] dark:hover:text-[#D8BD82] font-semibold inline-flex items-center gap-1"
            >
              <RefreshCw className={`w-3 h-3 ${checking ? 'animate-spin' : ''}`} />
              {isAr ? 'فحص التحديث' : 'Check Updates'}
            </button>
          </div>
        </div>
      </div>
    </>
  );
};
