import React, { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { parseOptionalApiJson } from '../lib/httpClient';
import { NABD_OFFICIAL_LOGO_URL } from './nabd/NabdLogo';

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
  const [progress, setProgress] = useState(28);

  useEffect(() => {
    let active = true;
    const runChecks = async () => {
      try {
        setProgress(52);
        const res = await fetch('/api/health');
        const data = await parseOptionalApiJson<HealthStatus>(res);
        if (!active) return;
        setStatusText(
          data
            ? `تم التحقق من الإصدار ${data.latestAppVersion} · جاهزية نبض كاش V2`
            : 'تهيئة واجهة NABD CASH – نبض كاش'
        );
        setProgress(100);
        setTimeout(() => {
          if (active) onComplete(data);
        }, 360);
      } catch {
        if (!active) return;
        setProgress(100);
        setTimeout(() => {
          if (active) onComplete(null);
        }, 300);
      }
    };
    runChecks();
    return () => {
      active = false;
    };
  }, [onComplete]);

  return (
    <div className="fixed inset-0 z-50 nabd-gradient-royal text-white flex flex-col items-center justify-center p-6">
      <div className="max-w-sm w-full text-center animate-rukn-enter">
        <div className="w-28 h-28 mx-auto mb-6 rounded-3xl overflow-hidden border border-white/40 shadow-2xl bg-white p-2">
          <img
            src={NABD_OFFICIAL_LOGO_URL}
            alt="شعار نبض كاش NABD CASH"
            className="w-full h-full object-contain"
          />
        </div>
        <h1 className="text-3xl font-extrabold tracking-tight text-white mb-1">
          NABD <span className="text-[#7DD3FC]">CASH</span>
        </h1>
        <p className="text-sm text-purple-100 font-semibold mb-8">
          نبض كاش... عالمك المالي والخدمات الرقمية بين يديك.
        </p>

        <div className="w-full h-1.5 bg-white/20 rounded-full overflow-hidden mb-3">
          <div
            className="h-full bg-gradient-to-l from-[#06B6D4] to-[#7DD3FC] transition-all duration-300"
            style={{ width: `${progress}%` }}
          />
        </div>

        <div className="flex items-center justify-center gap-2 text-xs text-purple-50">
          <ShieldCheck className="w-4 h-4 text-[#7DD3FC]" />
          <span>{statusText}</span>
        </div>
      </div>
    </div>
  );
};
