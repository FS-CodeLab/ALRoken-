import React, { useCallback, useEffect, useState } from 'react';
import { Download, RefreshCw, Share, Smartphone, Sparkles, WifiOff } from 'lucide-react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import {
  CURRENT_APP_VERSION,
  CURRENT_VERSION_CODE,
  evaluateAppVersionPolicy,
  type AppReleasePolicy,
} from '../lib/appVersion';
import { useOnlineStatus } from '../lib/useOnlineStatus';
import { usePWAInstall } from '../lib/usePWAInstall';
import { PremiumButton, PremiumModal } from './ui/RuknDesignSystem';

export const OfflineIndicator: React.FC<{ lang?: 'ar' | 'en' }> = ({ lang = 'ar' }) => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="bg-[#D64C55] text-white px-4 py-2 text-xs font-bold flex items-center justify-center gap-2 no-print"
    >
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>
        {lang === 'ar'
          ? 'لا يوجد اتصال بالإنترنت حالياً — التحويلات والعمليات المالية معطلة مؤقتاً لحماية حسابك.'
          : 'Offline mode — financial transfers are temporarily disabled until internet connectivity is restored.'}
      </span>
    </div>
  );
};

export const PWAInstallButton: React.FC<{ lang?: 'ar' | 'en' }> = ({ lang = 'ar' }) => {
  const { showInstallAction, promptInstall } = usePWAInstall();
  const [iosModalOpen, setIosModalOpen] = useState(false);

  if (!showInstallAction) return null;

  const handleClick = async () => {
    const res = await promptInstall();
    if (res === 'ios-guide') {
      setIosModalOpen(true);
    }
  };

  return (
    <>
      <PremiumButton
        variant="gold"
        size="sm"
        onClick={handleClick}
        icon={<Download className="w-3.5 h-3.5" />}
      >
        {lang === 'ar' ? 'تثبيت التطبيق' : 'Install App'}
      </PremiumButton>

      <PremiumModal
        open={iosModalOpen}
        onClose={() => setIosModalOpen(false)}
        title={lang === 'ar' ? 'تثبيت محفظة الركن على iPhone / iPad' : 'Install RUKN WALLET on iOS'}
        size="sm"
      >
        <div className="space-y-4 text-sm text-[#172C46] dark:text-[#E2E8F0]">
          <div className="flex items-start gap-3">
            <Smartphone className="w-5 h-5 text-[#C6A66B] shrink-0 mt-0.5" />
            <p>
              {lang === 'ar'
                ? 'لتثبيت التطبيق كتطبيق مستقل على الشاشة الرئيسية لنظام iOS:'
                : 'To install as an app on your iOS Home Screen:'}
            </p>
          </div>
          <ol className="list-decimal list-inside space-y-2 text-xs leading-relaxed">
            <li className="flex items-center gap-2">
              <Share className="w-4 h-4 text-[#C6A66B] shrink-0" />
              <span>
                {lang === 'ar'
                  ? 'اضغط على زر المشاركة (Share) في شريط Safari بالأسفل.'
                  : 'Tap the Share button in Safari toolbar.'}
              </span>
            </li>
            <li>
              {lang === 'ar'
                ? 'اختر «إضافة إلى الشاشة الرئيسية» (Add to Home Screen).'
                : 'Select "Add to Home Screen".'}
            </li>
            <li>
              {lang === 'ar' ? 'اضغط على «إضافة» (Add) لتشغيل التطبيق مباشرة.' : 'Tap "Add" to finish.'}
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
        registration.update().catch(() => {
          // Ignore offline SW update check failure
        });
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
      // Silent network fail; offline mode uses OfflineIndicator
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
      className="fixed bottom-20 lg:bottom-5 left-4 right-4 sm:left-6 sm:right-auto z-50 max-w-md rounded-2xl bg-[#172C46] text-white border border-[#C6A66B]/50 p-4 shadow-2xl flex items-center justify-between gap-3 no-print backdrop-blur-md"
    >
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-[#D8BD82] shrink-0" />
          <p className="text-xs font-extrabold text-[#D8BD82]">
            {lang === 'ar'
              ? 'يتوفر تحديث جديد عبر الهواء (OTA)'
              : 'Over-the-Air (OTA) Update Ready'}
          </p>
        </div>
        <p className="mt-1 text-[11px] text-white/85 leading-relaxed">
          {otaPolicyUpdate
            ? lang === 'ar'
              ? `الإصدار ${otaPolicyUpdate.availableVersion} متاح الآن (الحالي v${CURRENT_APP_VERSION}). أعد التحميل لتطبيق التحسينات.`
              : `Version ${otaPolicyUpdate.availableVersion} is live (current v${CURRENT_APP_VERSION}). Reload to update.`
            : lang === 'ar'
              ? 'تم تنزيل حزمة تحديث جديدة في الخلفية — أعد تحميل التطبيق الآن.'
              : 'A new update bundle is cached — reload now to apply the latest updates.'}
        </p>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <PremiumButton
          variant="gold"
          size="sm"
          loading={reloading}
          onClick={handleApplyOtaUpdate}
          icon={<RefreshCw className="w-3.5 h-3.5" />}
        >
          {lang === 'ar' ? 'تحديث الآن' : 'Update'}
        </PremiumButton>
        <button
          type="button"
          onClick={handleDismiss}
          className="px-2 py-1 text-[11px] text-white/70 hover:text-white transition-colors"
        >
          {lang === 'ar' ? 'لاحقاً' : 'Later'}
        </button>
      </div>
    </div>
  );
};
