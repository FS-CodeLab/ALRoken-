import React, { useState } from 'react';
import { Download, RefreshCw, Share, Smartphone, WifiOff } from 'lucide-react';
import { useRegisterSW } from 'virtual:pwa-register/react';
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
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW();

  if (!needRefresh) return null;

  return (
    <div
      role="alert"
      className="fixed bottom-20 lg:bottom-5 left-4 right-4 sm:left-6 sm:right-auto z-50 max-w-sm rounded-2xl bg-[#172C46] text-white border border-[#C6A66B]/40 p-4 shadow-2xl flex items-center justify-between gap-3 no-print"
    >
      <div className="min-w-0">
        <p className="text-xs font-extrabold text-[#D8BD82]">
          {lang === 'ar' ? 'يتوفر تحديث جديد للتطبيق' : 'App update available'}
        </p>
        <p className="mt-0.5 text-[11px] text-white/80">
          {lang === 'ar' ? 'حدّث الآن للحصول على آخر التحسينات الأمنية.' : 'Refresh to apply the latest security updates.'}
        </p>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <PremiumButton
          variant="gold"
          size="sm"
          onClick={() => updateServiceWorker(true)}
          icon={<RefreshCw className="w-3.5 h-3.5" />}
        >
          {lang === 'ar' ? 'تحديث' : 'Update'}
        </PremiumButton>
        <button
          type="button"
          onClick={() => setNeedRefresh(false)}
          className="px-2 py-1 text-[11px] text-white/70 hover:text-white"
        >
          {lang === 'ar' ? 'لاحقاً' : 'Later'}
        </button>
      </div>
    </div>
  );
};
