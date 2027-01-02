import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3, PieChart as PieIcon } from 'lucide-react';

export type ChartCurrency = 'ILS' | 'USD' | 'JOD' | 'EGP';

const META: Record<ChartCurrency, { labelAr: string; symbol: string; color: string; div: number }> = {
  ILS: { labelAr: 'شيكل (ILS)', symbol: '₪', color: '#7C3AED', div: 100 },
  USD: { labelAr: 'دولار (USD)', symbol: '$', color: '#0EA5E9', div: 100 },
  JOD: { labelAr: 'دينار (JOD)', symbol: 'د.أ', color: '#14B8A6', div: 1000 },
  EGP: { labelAr: 'جنيه (EGP)', symbol: 'ج.م', color: '#9333EA', div: 100 },
};

// Approximate USD-equivalent visual weighting strictly for percentage ring visualization
const VISUAL_USD_RATE: Record<ChartCurrency, number> = {
  ILS: 0.27,
  USD: 1.0,
  JOD: 1.41,
  EGP: 0.02,
};

export const NabdCurrencyChart: React.FC<{
  balancesMinor: Record<ChartCurrency, number>;
  hideBalance: boolean;
  lang: 'ar' | 'en';
}> = ({ balancesMinor, hideBalance, lang }) => {
  const [chartType, setChartType] = useState<'pie' | 'bar'>('pie');
  const isAr = lang === 'ar';

  const data = useMemo(() => {
    const raw = (['ILS', 'USD', 'JOD', 'EGP'] as ChartCurrency[]).map((cur) => {
      const m = META[cur];
      const amount = (balancesMinor[cur] || 0) / m.div;
      const equivUsd = Math.max(0, amount * VISUAL_USD_RATE[cur]);
      return {
        currency: cur,
        name: m.labelAr,
        symbol: m.symbol,
        color: m.color,
        amount,
        equivUsd,
      };
    });
    const totalEquiv = raw.reduce((a, b) => a + b.equivUsd, 0);
    return raw.map((item) => ({
      ...item,
      percent: totalEquiv > 0 ? Math.round((item.equivUsd / totalEquiv) * 1000) / 10 : 0,
    }));
  }, [balancesMinor]);

  const hasAnyBalance = data.some((d) => d.amount > 0);
  const displayData = hasAnyBalance
    ? data.filter((d) => d.amount > 0)
    : data.map((d) => ({ ...d, equivUsd: 1, percent: 25 }));

  return (
    <div className="rounded-3xl bg-white dark:bg-[#1E1642] border border-[#E5E7EB] dark:border-purple-400/20 p-5 shadow-sm space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold text-[#2E1065] dark:text-white">
            {isAr ? 'توزيع الأرصدة حسب العملة' : 'Balance Distribution by Currency'}
          </h3>
          <p className="text-[11px] text-[#64748B] dark:text-slate-300 mt-0.5">
            {hasAnyBalance
              ? isAr
                ? 'نسب توزيع تقديرية مبنية على رصيدك الحالي لكل عملة.'
                : 'Estimated visual weighting of your current balances.'
              : isAr
              ? 'الأرصدة الحالية صفر — سيظهر التوزيع الفعلي فور الإيداع.'
              : 'All balances are currently zero.'}
          </p>
        </div>

        <div className="flex items-center gap-1 bg-purple-50 dark:bg-purple-950/50 p-1 rounded-xl">
          <button
            type="button"
            onClick={() => setChartType('pie')}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 transition-colors ${
              chartType === 'pie'
                ? 'bg-[#6D28D9] text-white shadow-sm'
                : 'text-[#6D28D9] dark:text-purple-200 hover:bg-purple-100/70'
            }`}
          >
            <PieIcon className="w-3.5 h-3.5" />
            <span>{isAr ? 'دائري' : 'Donut'}</span>
          </button>
          <button
            type="button"
            onClick={() => setChartType('bar')}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 transition-colors ${
              chartType === 'bar'
                ? 'bg-[#6D28D9] text-white shadow-sm'
                : 'text-[#6D28D9] dark:text-purple-200 hover:bg-purple-100/70'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span>{isAr ? 'أعمدة' : 'Bar'}</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
        <div className="md:col-span-6 h-52 w-full">
          <ResponsiveContainer width="100%" height="100%">
            {chartType === 'pie' ? (
              <PieChart>
                <Pie
                  data={displayData}
                  dataKey="equivUsd"
                  nameKey="name"
                  innerRadius={52}
                  outerRadius={80}
                  paddingAngle={3}
                >
                  {displayData.map((entry) => (
                    <Cell key={entry.currency} fill={entry.color} stroke="none" />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(_v: unknown, _n: unknown, item: { payload?: (typeof displayData)[number] }) => {
                    const p = item?.payload;
                    if (!p) return ['', ''];
                    if (hideBalance) return ['••••', p.name];
                    return [
                      `${p.amount.toLocaleString('en-US', {
                        minimumFractionDigits: p.currency === 'JOD' ? 3 : 2,
                        maximumFractionDigits: p.currency === 'JOD' ? 3 : 2,
                      })} ${p.currency} (${p.percent}%)`,
                      p.name,
                    ];
                  }}
                />
              </PieChart>
            ) : (
              <BarChart data={data}>
                <XAxis dataKey="currency" tick={{ fontSize: 11, fill: '#64748B' }} />
                <YAxis hide />
                <Tooltip
                  formatter={(_v: unknown, _n: unknown, item: { payload?: (typeof data)[number] }) => {
                    const p = item?.payload;
                    if (!p) return ['', ''];
                    if (hideBalance) return ['••••', p.name];
                    return [
                      `${p.amount.toLocaleString('en-US', {
                        minimumFractionDigits: p.currency === 'JOD' ? 3 : 2,
                        maximumFractionDigits: p.currency === 'JOD' ? 3 : 2,
                      })} ${p.currency}`,
                      p.name,
                    ];
                  }}
                />
                <Bar dataKey="equivUsd" radius={[10, 10, 0, 0]}>
                  {data.map((entry) => (
                    <Cell key={entry.currency} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            )}
          </ResponsiveContainer>
        </div>

        <div className="md:col-span-6 space-y-2.5">
          {data.map((item) => (
            <div
              key={item.currency}
              className="flex items-center justify-between p-2.5 rounded-2xl bg-[#F7FAFC] dark:bg-[#0F0A29]/60 border border-[#E5E7EB] dark:border-purple-400/15 text-xs"
            >
              <div className="flex items-center gap-2.5">
                <span
                  className="w-3 h-3 rounded-full shrink-0"
                  style={{ backgroundColor: item.color }}
                />
                <span className="font-bold text-[#1E1B4B] dark:text-slate-100">{item.name}</span>
              </div>
              <div className="text-end font-mono-tabular">
                <div className="font-extrabold text-[#2E1065] dark:text-white">
                  {hideBalance
                    ? `•••• ${item.symbol}`
                    : `${item.amount.toLocaleString('en-US', {
                        minimumFractionDigits: item.currency === 'JOD' ? 3 : 2,
                        maximumFractionDigits: item.currency === 'JOD' ? 3 : 2,
                      })} ${item.symbol}`}
                </div>
                <div className="text-[10px] text-[#64748B] dark:text-slate-400">{item.percent}%</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
