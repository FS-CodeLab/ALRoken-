import React, { useMemo } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowDownLeft, ArrowUpRight, BarChart3, Hash, Wallet } from 'lucide-react';
import { build30DayTransferAnalytics, CashflowTransactionLike } from '../lib/cashflowAnalytics';
import { Currency, formatMinorUnits } from '../lib/ledgerEngine';
import {
  CurrencySelector,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  PremiumCard,
} from './ui/RuknDesignSystem';

export interface TransferAnalytics30DayPanelProps {
  transactions: CashflowTransactionLike[];
  uid: string;
  currency: Currency;
  onCurrencyChange: (currency: Currency) => void;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  lang?: 'ar' | 'en';
}

export const TransferAnalytics30DayPanel: React.FC<TransferAnalytics30DayPanelProps> = ({
  transactions,
  uid,
  currency,
  onCurrencyChange,
  loading = false,
  error = null,
  onRetry,
  lang = 'ar',
}) => {
  const analytics = useMemo(
    () => build30DayTransferAnalytics(transactions, uid, currency),
    [transactions, uid, currency]
  );

  const isAr = lang === 'ar';

  return (
    <PremiumCard padding="md" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-[#172C46] text-[#C6A66B] flex items-center justify-center shrink-0">
            <BarChart3 className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base sm:text-lg font-extrabold text-[#172C46] dark:text-[#F8F7F3]">
              {isAr ? 'إحصائيات التحويلات — آخر 30 يوماً' : 'Transfer Analytics — Last 30 Days'}
            </h3>
            <p className="text-xs text-[#718096] dark:text-[#94A3B8]">
              {isAr
                ? `بيانات حقيقية محسوبة لعملة ${currency} فقط دون دمج العملات`
                : `Real settled ledger data for ${currency} only`}
            </p>
          </div>
        </div>
        <CurrencySelector value={currency} onChange={onCurrencyChange} />
      </div>

      {/* 4 KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-xl bg-[#F8F7F3] dark:bg-[#091321]/70 border border-[#E2DFD5] dark:border-[#C6A66B]/15">
          <div className="flex items-center justify-between text-xs text-[#718096] dark:text-[#94A3B8]">
            <span>{isAr ? 'إجمالي التحويلات' : 'Total Transfers'}</span>
            <Wallet className="w-4 h-4 text-[#C6A66B]" />
          </div>
          <p className="mt-1.5 text-base sm:text-lg font-extrabold font-mono-tabular text-[#172C46] dark:text-[#F8F7F3]" dir="ltr">
            {formatMinorUnits(analytics.totalVolumeMinor, currency)}
          </p>
        </div>

        <div className="p-3.5 rounded-xl bg-[#16865D]/8 dark:bg-[#16865D]/15 border border-[#16865D]/20">
          <div className="flex items-center justify-between text-xs text-[#116948] dark:text-[#4ED29F]">
            <span>{isAr ? 'التحويلات الواردة' : 'Incoming'}</span>
            <ArrowDownLeft className="w-4 h-4" />
          </div>
          <p className="mt-1.5 text-base sm:text-lg font-extrabold font-mono-tabular text-[#16865D] dark:text-[#4ED29F]" dir="ltr">
            {formatMinorUnits(analytics.incomingTotalMinor, currency)}
          </p>
        </div>

        <div className="p-3.5 rounded-xl bg-[#D64C55]/8 dark:bg-[#D64C55]/15 border border-[#D64C55]/20">
          <div className="flex items-center justify-between text-xs text-[#A62B34] dark:text-[#F58B92]">
            <span>{isAr ? 'التحويلات الصادرة' : 'Outgoing'}</span>
            <ArrowUpRight className="w-4 h-4" />
          </div>
          <p className="mt-1.5 text-base sm:text-lg font-extrabold font-mono-tabular text-[#D64C55] dark:text-[#F58B92]" dir="ltr">
            {formatMinorUnits(analytics.outgoingTotalMinor, currency)}
          </p>
        </div>

        <div className="p-3.5 rounded-xl bg-[#172C46]/6 dark:bg-[#172C46]/60 border border-[#172C46]/15 dark:border-[#C6A66B]/20">
          <div className="flex items-center justify-between text-xs text-[#718096] dark:text-[#D8BD82]">
            <span>{isAr ? 'عدد العمليات' : 'Transactions'}</span>
            <Hash className="w-4 h-4 text-[#C6A66B]" />
          </div>
          <p className="mt-1.5 text-base sm:text-lg font-extrabold font-mono-tabular text-[#172C46] dark:text-[#F8F7F3]">
            {analytics.totalTransactionsCount}
          </p>
        </div>
      </div>

      {/* States: Error -> Loading Skeleton -> Empty -> Real Recharts ComposedChart */}
      {error ? (
        <ErrorState
          title={isAr ? 'تعذر تحميل إحصائيات التحويلات' : 'Analytics Load Error'}
          message={error}
          onRetry={onRetry}
          retryLabel={isAr ? 'إعادة المحاولة' : 'Retry'}
        />
      ) : loading ? (
        <div className="p-4 rounded-xl border border-[#E2DFD5] dark:border-[#C6A66B]/15">
          <LoadingSkeleton lines={5} height="h-6" />
        </div>
      ) : !analytics.hasData ? (
        <EmptyState
          icon={<BarChart3 className="w-6 h-6" />}
          title={
            isAr
              ? `لا توجد تحويلات مسجلة بعملة ${currency} خلال آخر 30 يوماً`
              : `No settled ${currency} transfers in the last 30 days`
          }
          description={
            isAr
              ? 'ستظهر الأعمدة البيانية ومنحنى عدد العمليات تلقائياً فور تنفيذ أول معاملة مالية.'
              : 'Daily incoming, outgoing, and count metrics will appear here automatically after your first settled transaction.'
          }
        />
      ) : (
        <div className="h-[290px] sm:h-[320px] w-full pt-2" dir="ltr">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={analytics.points} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(198, 166, 107, 0.2)" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: '#718096' }}
                axisLine={{ stroke: 'rgba(113, 128, 150, 0.25)' }}
                tickLine={false}
                minTickGap={16}
              />
              <YAxis
                yAxisId="amount"
                tick={{ fontSize: 11, fill: '#718096' }}
                axisLine={false}
                tickLine={false}
                width={52}
              />
              <YAxis
                yAxisId="count"
                orientation="right"
                allowDecimals={false}
                tick={{ fontSize: 11, fill: '#C6A66B' }}
                axisLine={false}
                tickLine={false}
                width={32}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#0F1E32',
                  borderColor: 'rgba(198, 166, 107, 0.4)',
                  borderRadius: '12px',
                  color: '#F8F7F3',
                  fontSize: '12px',
                }}
                labelStyle={{ color: '#D8BD82', fontWeight: 700, marginBottom: '4px' }}
              />
              <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
              <Bar
                yAxisId="amount"
                dataKey="incomingAmount"
                name={isAr ? `الوارد (${currency})` : `Incoming (${currency})`}
                fill="#16865D"
                radius={[4, 4, 0, 0]}
                maxBarSize={18}
              />
              <Bar
                yAxisId="amount"
                dataKey="outgoingAmount"
                name={isAr ? `الصادر (${currency})` : `Outgoing (${currency})`}
                fill="#D64C55"
                radius={[4, 4, 0, 0]}
                maxBarSize={18}
              />
              <Line
                yAxisId="count"
                type="monotone"
                dataKey="transactionCount"
                name={isAr ? 'عدد العمليات' : 'Transactions'}
                stroke="#C6A66B"
                strokeWidth={2.2}
                dot={{ r: 2.5, fill: '#C6A66B' }}
                activeDot={{ r: 4 }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
    </PremiumCard>
  );
};
