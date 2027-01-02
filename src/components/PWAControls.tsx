import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Download, RefreshCw, Share, Smartphone, Sparkles, WifiOff } from 'lucide-react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import {
  CURRENT_APP_VERSION,
  CURRENT_VERSION_CODE,
  evaluateAppVersionPolicy,
  type AppReleasePolicy,
} from '../lib/appVersion';
import { useOnlineStatus } from '../lib/useOnlineStatus';
import { usePWAInstall } from '../lib/usePWAInstall';
import { NABD_OFFICIAL_LOGO_URL } from './nabd/NabdLogo';
import { PremiumModal } from './ui/RuknDesignSystem';

export const OfflineIndicator: React.FC<{ lang?: 'ar' | 'en' }> = ({ lang = 'ar' }) => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="bg-[#DC2626] text-white px-4 py-2 text-xs font-bold flex items-center justify-center gap-2 no-print"
    >
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>
        {lang === 'ar'
          ? 'لا يوجد اتصال بالإنترنت حالياً — العمليات المالية والتحويلات موقوفة مؤقتاً لحماية حسابك.'
          : 'Offline mode — financial operations are paused until connectivity is restored.'}
      </span>
    </div>
  );
};

export const PWAInstallButton: React.FC<{ lang?: 'ar' | 'en'; compact?: boolean }> = ({
  lang = 'ar',
  compact = false,
}) => {
  const { showInstallAction, promptInstall } = usePWAInstall();
  const [iosModalOpen, setIosModalOpen] = useState(false);
  const [installToast, setInstallToast] = useState<string | null>(null);

  if (!showInstallAction) return null;

  const handleClick = async () => {
    const res = await promptInstall();
    if (res === 'accepted') {
      setInstallToast(
        lang === 'ar'
          ? 'تم إرسال طلب تثبيت تطبيق نبض كاش بنجاح.'
          : 'NABD CASH installation accepted.'
      );
      window.setTimeout(() => setInstallToast(null), 4000);
    } else if (res === 'ios-guide') {
      setIosModalOpen(true);
    } else if (res === 'dismissed') {
      setInstallToast(
        lang === 'ar'
          ? 'يمكنك تثبيت تطبيق نبض كاش في أي وقت من قائمة المتصفح.'
          : 'You can install NABD CASH anytime from your browser menu.'
      );
      window.setTimeout(() => setInstallToast(null), 3500);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={`inline-flex items-center justify-center gap-2 font-bold rounded-xl bg-gradient-to-l from-[#6D28D9] to-[#0EA5E9] hover:from-[#5B21B6] hover:to-[#0284C7] text-white shadow-sm transition-all whitespace-nowrap shrink-0 ${
          compact ? 'px-3 py-2 text-xs min-h-[38px]' : 'px-3.5 py-2 text-xs min-h-[40px]'
        }`}
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>{lang === 'ar' ? 'تثبيت تطبيق نبض كاش' : 'Install NABD CASH'}</span>
      </button>

      {installToast && (
        <div
          role="status"
          className="fixed top-20 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-2xl bg-[#2E1065] text-white border border-[#7DD3FC]/40 shadow-xl text-xs font-bold flex items-center gap-2 no-print"
        >
          <CheckCircle2 className="w-4 h-4 text-[#14B8A6]" />
          <span>{installToast}</span>
        </div>
      )}

      <PremiumModal
        open={iosModalOpen}
        onClose={() => setIosModalOpen(false)}
        title={lang === 'ar' ? 'تثبيت تطبيق نبض كاش على iPhone / iPad' : 'Install NABD CASH on iOS'}
        size="sm"
      >
        <div className="space-y-4 text-sm text-[#1E1B4B] dark:text-[#E2E8F0]">
          <div className="flex items-center gap-3 p-3 rounded-2xl bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-700/30">
            <img
              src={NABD_OFFICIAL_LOGO_URL}
              alt="NABD CASH"
              className="w-12 h-12 rounded-xl bg-white p-1 object-contain shrink-0"
            />
            <div className="text-xs leading-relaxed">
              <p className="font-extrabold text-[#4C1D95] dark:text-purple-200">
                {lang === 'ar' ? 'نبض كاش على شاشتك الرئيسية' : 'NABD CASH on your Home Screen'}
              </p>
              <p className="text-[#64748B] dark:text-slate-300">
                {lang === 'ar'
                  ? 'افتح التطبيق بلمسة واحدة كتطبيق أصلي وآمن.'
                  : 'Launch NABD CASH directly like a native app.'}
              </p>
            </div>
          </div>

          <ol className="list-decimal list-inside space-y-2.5 text-xs leading-relaxed">
            <li className="flex items-center gap-2">
              <Share className="w-4 h-4 text-[#6D28D9] dark:text-purple-300 shrink-0" />
              <span>
                {lang === 'ar'
                  ? 'اضغط على زر المشاركة (Share) في شريط Safari بالأسفل.'
                  : 'Tap the Share button in Safari toolbar.'}
              </span>
            </li>
            <li className="flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-[#0EA5E9] shrink-0" />
              <span>
                {lang === 'ar'
                  ? 'اختر «إضافة إلى الشاشة الرئيسية» (Add to Home Screen).'
                  : 'Select "Add to Home Screen".'}
              </span>
            </li>
            <li>
              {lang === 'ar' ? 'اضغط على «إضافة» (Add) لتشغيل نبض كاش مباشرة.' : 'Tap "Add" to finish.'}
            </li>
          </ol>
        </div>
      </PremiumModal>
    </>
  );
};

export const SWUpdatePrompt: React.FC<{ lang?: 'ar' | 'en' }> = ({ lang = 'ar' }) => {
  const [swRegistration, setSwRegistration] = useState<ServiceWorkerRegistration | null>(null);
  const [otaPolicyUpdate, setOtaPolicyUpdate] = useState<{
    availableVersion: string;
    notes?: string;
  } | null>(null);
  const [dismissedOtaVersion, setDismissedOtaVersion] = useState<string>('');
  const [reloading, setReloading] = useState(false);

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_swUrl, registration) {
      if (registration) {
        setSwRegistration(registration);
        registration.update().catch(() => {});
      }
    },
  });

  const checkOtaReleaseOnStartup = useCallback(async () => {
    try {
      if (swRegistration) {
        swRegistration.update().catch(() => {});
      }
      const res = await fetch('/api/app/version', {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return;
      const ctype = res.headers.get('content-type') || '';
      if (!ctype.includes('application/json')) return;
      const data = (await res.json()) as Partial<AppReleasePolicy> & { ok?: boolean };
      if (!data || !data.latestAppVersion) return;

      const evalResult = evaluateAppVersionPolicy(
        data,
        CURRENT_APP_VERSION,
        CURRENT_VERSION_CODE
      );

      if (evalResult.updateAvailable && !evalResult.mandatoryUpdateRequired) {
        setOtaPolicyUpdate({
          availableVersion: evalResult.latestVersion,
          notes: lang === 'ar' ? data.releaseNotesAr : data.releaseNotesEn,
        });
      }
    } catch {
      // Silent network fail
    }
  }, [lang, swRegistration]);

  useEffect(() => {
    void checkOtaReleaseOnStartup();
    const intervalId = window.setInterval(() => {
      void checkOtaReleaseOnStartup();
    }, 5 * 60 * 1000);
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void checkOtaReleaseOnStartup();
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [checkOtaReleaseOnStartup]);

  const showOtaBanner =
    needRefresh ||
    Boolean(otaPolicyUpdate && otaPolicyUpdate.availableVersion !== dismissedOtaVersion);

  if (!showOtaBanner) return null;

  const handleApplyOtaUpdate = async () => {
    setReloading(true);
    try {
      if (needRefresh) {
        await updateServiceWorker(true);
      } else if (swRegistration) {
        await swRegistration.update().catch(() => {});
        if (swRegistration.waiting) {
          swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
        window.location.reload();
      } else {
        window.location.reload();
      }
    } catch {
      window.location.reload();
    }
  };

  const handleDismiss = () => {
    setNeedRefresh(false);
    if (otaPolicyUpdate?.availableVersion) {
      setDismissedOtaVersion(otaPolicyUpdate.availableVersion);
    }
  };

  return (
    <div
      role="alert"
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      className="fixed bottom-20 lg:bottom-5 left-4 right-4 sm:left-6 sm:right-auto z-50 max-w-md rounded-2xl bg-[#2E1065] text-white border border-[#7DD3FC]/40 p-4 shadow-2xl flex items-center justify-between gap-3 no-print backdrop-blur-md"
    >
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-[#7DD3FC] shrink-0" />
          <p className="text-xs font-extrabold text-[#7DD3FC]">
            {lang === 'ar'
              ? 'يتوفر تحديث جديد لتطبيق نبض كاش'
              : 'New NABD CASH Update Available'}
          </p>
        </div>
        <p className="mt-1 text-[11px] text-purple-100 leading-relaxed">
          {otaPolicyUpdate
            ? lang === 'ar'
              ? `الإصدار ${otaPolicyUpdate.availableVersion} متاح الآن. اضغط تحديث الآن لتطبيق المزايا الجديدة.`
              : `Version ${otaPolicyUpdate.availableVersion} is ready. Reload to update.`
            : lang === 'ar'
              ? 'تم تنزيل حزمة تحديث جديدة في الخلفية — اضغط «تحديث الآن».'
              : 'A new update bundle is ready — reload now.'}
        </p>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={handleApplyOtaUpdate}
          disabled={reloading}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-gradient-to-l from-[#0EA5E9] to-[#06B6D4] text-white text-xs font-bold shadow disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${reloading ? 'animate-spin' : ''}`} />
          <span>{lang === 'ar' ? 'تحديث الآن' : 'Update'}</span>
        </button>
        <button
          type="button"
          onClick={handleDismiss}
          className="px-2 py-1 text-[11px] text-purple-200 hover:text-white transition-colors"
        >
          {lang === 'ar' ? 'لاحقاً' : 'Later'}
        </button>
      </div>
    </div>
  );
};
