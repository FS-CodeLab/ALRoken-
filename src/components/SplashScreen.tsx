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
            ? `تم التحقق من الإصدار ${data.latestAppVersion} · تهيئة نبض كاش`
            : 'تهيئة واجهة NABD CASH – نبض كاش'
        );
        setProgress(100);
        setTimeout(() => {
          if (active) onComplete(data);
        }, 380);
      } catch {
        if (!active) return;
        setProgress(100);
        setTimeout(() => {
          if (active) onComplete(null);
        }, 320);
      }
    };
    runChecks();
    return () => {
      active = false;
    };
  }, [onComplete]);

  return (
    <div className="fixed inset-0 z-50 bg-gradient-to-br from-[#0F2942] via-[#1D4ED8] to-[#0EA5E9] text-white flex flex-col items-center justify-center p-6">
      <div className="max-w-sm w-full text-center animate-rukn-enter">
        <div className="w-24 h-24 mx-auto mb-6 rounded-3xl overflow-hidden border border-white/30 shadow-2xl bg-white/10">
          <img
            src="/src/assets/images/nabd_cash_emblem_1798895307811.jpg"
            alt="شعار نبض كاش NABD CASH"
            className="w-full h-full object-cover"
          />
        </div>
        <h1 className="text-3xl font-extrabold tracking-tight text-white mb-1">
          NABD CASH
        </h1>
        <p className="text-sm text-sky-100 font-semibold mb-8">
          نبض كاش... عالمك المالي والخدمات الرقمية بين يديك.
        </p>

        <div className="w-full h-1.5 bg-white/20 rounded-full overflow-hidden mb-3">
          <div
            className="h-full bg-[#F97316] transition-all duration-300"
            style={{ width: `${progress}%` }}
          />
        </div>

        <div className="flex items-center justify-center gap-2 text-xs text-sky-50">
          <ShieldCheck className="w-4 h-4 text-[#FDBA74]" />
          <span>{statusText}</span>
        </div>
      </div>
    </div>
  );
};
