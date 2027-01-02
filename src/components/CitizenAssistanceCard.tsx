import React, { useEffect, useState } from 'react';
import { HandHeart } from 'lucide-react';
import { getAuthHeaders } from '../lib/firebase';

interface CitizenAssistancePayout {
  id: string;
  programTitleAr: string;
  beneficiaryRef: string;
  assetCode: string;
  amountFormatted: string;
  status: string;
  paidAtIso?: string;
}

const STATUS_AR: Record<string, { label: string; cls: string }> = {
  PENDING_APPROVAL: { label: 'قيد الاعتماد', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  APPROVED: { label: 'معتمد للصرف', cls: 'bg-sky-50 text-sky-800 border-sky-200' },
  SCHEDULED: { label: 'مجدول', cls: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
  PROCESSING: { label: 'قيد التنفيذ', cls: 'bg-sky-50 text-sky-800 border-sky-200' },
  PAID: { label: 'تم الصرف', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  FAILED: { label: 'تعذر الصرف', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
  CANCELLED: { label: 'ملغي', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
};

export function CitizenAssistanceCard({ phoneE164 }: { phoneE164?: string }) {
  const [payouts, setPayouts] = useState<CitizenAssistancePayout[]>([]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const headers = await getAuthHeaders();
        const qs = phoneE164 ? `?phone=${encodeURIComponent(phoneE164)}` : '';
        const res = await fetch(`/api/citizen/assistance${qs}`, { headers });
        if (!res.ok) return;
        const data = (await res.json()) as { ok?: boolean; payouts?: CitizenAssistancePayout[] };
        if (active && data.ok && Array.isArray(data.payouts)) {
          setPayouts(data.payouts);
        }
      } catch {
        // Silent fallback if citizen has no institutional payouts or offline
      }
    })();
    return () => {
      active = false;
    };
  }, [phoneE164]);

  if (payouts.length === 0) return null;

  return (
    <div dir="rtl" className="rounded-2xl bg-white dark:bg-[#122238] border border-[#C6A66B]/40 p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm font-bold text-[#172C46] dark:text-[#F8F7F3]">
          <div className="w-8 h-8 rounded-xl bg-[#172C46] text-[#C6A66B] flex items-center justify-center">
            <HandHeart className="w-4 h-4" />
          </div>
          المساعدات المالية المخصصة لك
        </div>
        <span className="text-[11px] font-bold text-[#C6A66B]">{payouts.length} دفعة</span>
      </div>
      <div className="space-y-2">
        {payouts.map((p) => {
          const st = STATUS_AR[p.status] || { label: p.status, cls: 'bg-slate-100 text-slate-700 border-slate-200' };
          return (
            <div
              key={p.id}
              className="flex items-center justify-between gap-3 rounded-xl bg-[#F8F7F3] dark:bg-white/5 border border-[#172C46]/10 dark:border-white/10 px-3 py-2.5 text-xs"
            >
              <div>
                <div className="font-bold text-[#172C46] dark:text-white">{p.programTitleAr}</div>
                <div className="text-[11px] font-mono text-slate-500">{p.beneficiaryRef}</div>
              </div>
              <div className="text-left space-y-1">
                <div className="font-mono font-bold text-[#172C46] dark:text-[#E8D5B0]">
                  {p.amountFormatted} {p.assetCode}
                </div>
                <span className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold ${st.cls}`}>
                  {st.label}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
