import React, { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { parseOptionalApiJson } from '../lib/httpClient';

interface HealthStatus {
  status: string;
  latestAppVersion: string;
  minAppVersion: string;
  environment: string;
}

export const SplashScreen: React.FC<{
  onComplete: (health: HealthStatus | null) => void;
}> = ({ onComplete }) => {
  const [statusText, setStatusText] = useState('جاري فحص الاتصال بالخادم المركزي...');
  const [progress, setProgress] = useState(25);

  useEffect(() => {
    let active = true;
    const runChecks = async () => {
      try {
        setProgress(45);
        const res = await fetch('/api/health');
        const data = await parseOptionalApiJson<HealthStatus>(res);
        if (!active) return;
        setStatusText(
          data
            ? `تم التحقق من الإصدار ${data.latestAppVersion} · تهيئة المحفظة`
            : 'تهيئة واجهة RUKN WALLET 2026'
        );
        setProgress(100);
        setTimeout(() => {
          if (active) onComplete(data);
        }, 420);
      } catch {
        if (!active) return;
        setProgress(100);
        setTimeout(() => {
          if (active) onComplete(null);
        }, 350);
      }
    };
    runChecks();
    return () => {
      active = false;
    };
  }, [onComplete]);

  return (
    <div className="fixed inset-0 z-50 bg-[#172C46] text-white flex flex-col items-center justify-center p-6">
      <div className="max-w-sm w-full text-center animate-rukn-enter">
        <div className="w-24 h-24 mx-auto mb-6 rounded-2xl overflow-hidden border border-[#C6A66B]/40 shadow-2xl bg-[#0F1E32]">
          <img
            src="/src/assets/images/rukn_brand_emblem_1796218109232.jpg"
            alt="شعار الركن RUKN WALLET"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-white mb-1">
          RUKN WALLET 2026
        </h1>
        <p className="text-sm text-[#C6A66B] font-medium mb-8">
          الركن – المنظومة المالية الرقمية المتكاملة
        </p>

        <div className="w-full h-1.5 bg-white/10 rounded-full overflow-hidden mb-3">
          <div
            className="h-full bg-[#C6A66B] transition-all duration-300"
            style={{ width: `${progress}%` }}
          />
        </div>

        <div className="flex items-center justify-center gap-2 text-xs text-slate-300">
          <ShieldCheck className="w-4 h-4 text-[#C6A66B]" />
          <span>{statusText}</span>
        </div>
      </div>
    </div>
  );
};
