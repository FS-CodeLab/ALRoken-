import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Printer,
  Scale,
} from 'lucide-react';
import {
  Currency,
  formatMinorUnits,
  verifyLedgerReconciliation,
} from '../lib/ledgerEngine';
import {
  AuditLogDoc,
  CashAgentDoc,
  CorporateAccountDoc,
  CustomerAccountDoc,
  ExternalAdapterDoc,
  ExternalTransferDoc,
  LedgerEntryDoc,
  LedgerTransactionDoc,
  MerchantDoc,
  SecurityEventDoc,
  SmsOutboxDoc,
  SmsTemplateDoc,
  WalletDoc,
  WebhookEndpointDoc,
  exportGenericCsv,
  exportSpreadsheetXls,
} from '../lib/ruknService';

type ReportCategory =
  | 'WALLETS'
  | 'CUSTOMERS_KYC'
  | 'TRANSFERS'
  | 'COMMISSIONS'
  | 'CASH_AGENTS'
  | 'MERCHANTS'
  | 'SMS_TEMPLATES'
  | 'INTEGRATIONS_WEBHOOKS'
  | 'SECURITY_AUDIT'
  | 'RECONCILIATION';

const REPORT_CATEGORIES: Array<{ id: ReportCategory; label: string }> = [
  { id: 'WALLETS', label: '1. تقارير المحافظ والأرصدة' },
  { id: 'CUSTOMERS_KYC', label: '2. تقارير العملاء والتوثيق KYC' },
  { id: 'TRANSFERS', label: '3. تقارير الحوالات والعمليات' },
  { id: 'COMMISSIONS', label: '4. تقارير العمولات والإيرادات' },
  { id: 'CASH_AGENTS', label: '5. تقارير الوكلاء النقديين' },
  { id: 'MERCHANTS', label: '6. تقارير التجار ونقاط البيع' },
  { id: 'SMS_TEMPLATES', label: '7. تقارير رسائل SMS والقوالب' },
  { id: 'INTEGRATIONS_WEBHOOKS', label: '8. تقارير التكاملات وWebhooks' },
  { id: 'SECURITY_AUDIT', label: '9. تقارير الأمان والتدقيق' },
  { id: 'RECONCILIATION', label: '10. التسويات وميزان المراجعة المزدوج' },
];

interface AdminReportsCenterProps {
  customers: CustomerAccountDoc[];
  wallets: WalletDoc[];
  transactions: LedgerTransactionDoc[];
  corpAccount: CorporateAccountDoc;
  agents: CashAgentDoc[];
  merchants: MerchantDoc[];
  smsOutbox: SmsOutboxDoc[];
  smsTemplates: SmsTemplateDoc[];
  externalTransfers: ExternalTransferDoc[];
  webhookEndpoints: WebhookEndpointDoc[];
  externalAdapters: ExternalAdapterDoc[];
  securityEvents: SecurityEventDoc[];
  auditLogs: AuditLogDoc[];
  ledgerEntries: LedgerEntryDoc[];
}

export const AdminReportsCenter: React.FC<AdminReportsCenterProps> = ({
  customers,
  wallets,
  transactions,
  corpAccount,
  agents,
  merchants,
  smsOutbox,
  smsTemplates,
  externalTransfers,
  webhookEndpoints,
  externalAdapters,
  securityEvents,
  auditLogs,
  ledgerEntries,
}) => {
  const [category, setCategory] = useState<ReportCategory>('WALLETS');
  const [currencyFilter, setCurrencyFilter] = useState<'ALL' | Currency>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const reconciliation = useMemo(() => {
    return verifyLedgerReconciliation(
      ledgerEntries.map((e) => ({
        direction: e.direction,
        currency: e.currency,
        amountMinor: e.amountMinor,
      }))
    );
  }, [ledgerEntries]);

  const filteredTransactions = useMemo(() => {
    return transactions.filter((t) => {
      if (currencyFilter !== 'ALL' && t.currency !== currencyFilter) return false;
      if (statusFilter !== 'ALL' && t.status !== statusFilter) return false;
      const ms = t.createdAt?.toMillis?.() || 0;
      if (fromDate && ms < new Date(fromDate).getTime()) return false;
      if (toDate && ms > new Date(toDate).getTime() + 86400000) return false;
      return true;
    });
  }, [transactions, currencyFilter, statusFilter, fromDate, toDate]);

  const dataset = useMemo<{
    title: string;
    headers: string[];
    rows: Array<Array<string | number>>;
  }>(() => {
    switch (category) {
      case 'WALLETS': {
        const list = wallets.filter((w) => currencyFilter === 'ALL' || w.currency === currencyFilter);
        return {
          title: 'تقرير المحافظ والأرصدة متعددة العملات',
          headers: ['رقم المحفظة', 'رقم الحساب', 'العملة', 'الشخصي المتاح', 'المساعدات المتاح', 'المحجوز', 'الحالة'],
          rows: list.map((w) => [
            w.walletNumber,
            w.accountNumber,
            w.currency,
            formatMinorUnits(w.personalAvailableMinor, w.currency),
            formatMinorUnits(w.aidAvailableMinor, w.currency),
            formatMinorUnits(w.personalReservedMinor + w.aidReservedMinor, w.currency),
            w.status,
          ]),
        };
      }
      case 'CUSTOMERS_KYC':
        return {
          title: 'تقرير العملاء وحالة التوثيق KYC',
          headers: ['الاسم الكامل', 'اسم المستخدم', 'رقم الحساب', 'حالة KYC', 'الحد اليومي', 'الحد الشهري'],
          rows: customers.map((c) => [
            c.displayName,
            `@${c.username}`,
            c.accountNumber,
            c.kycStatus,
            typeof c.dailyTransferLimitMinor === 'number' ? formatMinorUnits(c.dailyTransferLimitMinor, c.preferredCurrency) : 'الافتراضي',
            typeof c.monthlyTransferLimitMinor === 'number' ? formatMinorUnits(c.monthlyTransferLimitMinor, c.preferredCurrency) : 'الافتراضي',
          ]),
        };
      case 'TRANSFERS':
        return {
          title: 'تقرير الحوالات والعمليات المالية',
          headers: ['المرجع', 'النوع', 'المرسل', 'المستفيد', 'العملة', 'المبلغ', 'العمولة', 'الحالة'],
          rows: filteredTransactions.map((t) => [
            t.referenceNumber,
            t.type,
            t.senderName || t.senderUid,
            t.recipientName || t.recipientUid,
            t.currency,
            formatMinorUnits(t.amountMinor, t.currency),
            formatMinorUnits(t.feeMinor, t.currency),
            t.status,
          ]),
        };
      case 'COMMISSIONS':
        return {
          title: 'تقرير العمولات والإيرادات والمصروفات المؤسسية',
          headers: ['البند المالي', 'المبلغ (ILS)', 'الوصف'],
          rows: [
            ['إيرادات العمولات', formatMinorUnits(corpAccount.commissionRevenueIlsMinor, 'ILS'), 'رسوم التحويلات (>3000 ₪ والخارجية)'],
            ['إيرادات الاشتراكات', formatMinorUnits(corpAccount.subscriptionRevenueIlsMinor, 'ILS'), 'رسوم خدمة SMS الشهرية'],
            ['إيرادات الخدمات والصرف', formatMinorUnits(corpAccount.serviceRevenueIlsMinor, 'ILS'), 'هوامش FX والفواتير'],
            ['الرصيد التشغيلي للشركة', formatMinorUnits(corpAccount.operatingBalanceIlsMinor, 'ILS'), 'خزينة العمليات'],
            ['مستحقات التجار', formatMinorUnits(corpAccount.merchantPayablesIlsMinor, 'ILS'), 'ذمم تسوية التجار'],
            ['مستحقات الوكلاء', formatMinorUnits(corpAccount.agentPayablesIlsMinor, 'ILS'), 'ذمم تسوية الوكلاء'],
          ],
        };
      case 'CASH_AGENTS':
        return {
          title: 'تقرير الوكلاء النقديين والسيولة',
          headers: ['الرمز', 'الوكيل', 'المدينة', 'سيولة ILS', 'سيولة USD', 'مستحقات التسوية', 'الحالة'],
          rows: agents.map((a) => [
            a.agentCode,
            a.name,
            a.city,
            formatMinorUnits(a.liquidityIlsMinor, 'ILS'),
            formatMinorUnits(a.liquidityUsdMinor, 'USD'),
            formatMinorUnits(a.settlementDueMinor, 'ILS'),
            a.status,
          ]),
        };
      case 'MERCHANTS':
        return {
          title: 'تقرير التجار ونقاط البيع والذمم',
          headers: ['رمز التاجر', 'الاسم', 'المدينة', 'العملة', 'الحد اليومي', 'رصيد التسوية', 'الحالة'],
          rows: merchants.map((m) => [
            m.merchantCode,
            m.name,
            m.city,
            m.currency,
            formatMinorUnits(m.dailyLimitMinor, m.currency),
            formatMinorUnits(m.settlementBalanceMinor, m.currency),
            m.status,
          ]),
        };
      case 'SMS_TEMPLATES':
        return {
          title: 'تقرير رسائل SMS الصادرة والقوالب المعتمدة',
          headers: ['معرّف الرسالة', 'الغرض', 'المرسل إليه', 'حالة الإرسال', 'معرّف المزود', 'القوالب النشطة'],
          rows: smsOutbox.slice(0, 100).map((s) => [
            s.msgId,
            s.purpose,
            s.maskedRecipient,
            s.deliveryStatus || s.status,
            s.providerMessageId || '—',
            `${smsTemplates.filter((t) => t.enabled).length} قالب مفعل`,
          ]),
        };
      case 'INTEGRATIONS_WEBHOOKS':
        return {
          title: 'تقرير التكاملات الخارجية وWebhooks',
          headers: ['القناة / المرجع', 'النوع', 'الحالة', 'HTTP', 'الزمن (ms)'],
          rows: [
            ...externalAdapters.map((a) => [
              a.providerName,
              `ADAPTER (${a.category})`,
              a.status,
              a.lastTestStatus || '—',
              a.lastLatencyMs ?? '—',
            ]),
            ...webhookEndpoints.map((w) => [
              w.label,
              'WEBHOOK HMAC-SHA256',
              w.enabled ? 'ENABLED' : 'DISABLED',
              w.lastHttpStatus ?? '—',
              w.lastLatencyMs ?? '—',
            ]),
            ...externalTransfers.slice(0, 40).map((et) => [
              et.referenceNumber,
              et.walletName,
              et.status,
              et.httpStatus ?? '—',
              et.latencyMs ?? '—',
            ]),
          ],
        };
      case 'SECURITY_AUDIT':
        return {
          title: 'تقرير الأمان وسجل التدقيق المالي',
          headers: ['المعرّف', 'الحدث / الإجراء', 'الفاعل', 'الهدف / الشدة', 'الملخص'],
          rows: [
            ...securityEvents.slice(0, 50).map((ev) => [
              ev.eventId,
              ev.eventType,
              ev.actorEmail || ev.uid || 'SYSTEM',
              ev.severity,
              ev.summary,
            ]),
            ...auditLogs.slice(0, 50).map((al) => [
              al.logId,
              al.action,
              al.actorEmail,
              `${al.targetType}:${al.targetId}`,
              al.reason || al.outcome,
            ]),
          ],
        };
      case 'RECONCILIATION':
        return {
          title: 'تقرير التسويات المالية وميزان المراجعة المزدوج',
          headers: ['العملة', 'إجمالي المدين (DEBIT)', 'إجمالي الدائن (CREDIT)', 'الفرق', 'حالة المطابقة'],
          rows: (['ILS', 'USD', 'JOD', 'EGP'] as Currency[]).map((cur) => {
            const deb = reconciliation.totalDebitsByCurrency[cur];
            const cred = reconciliation.totalCreditsByCurrency[cur];
            const diff = reconciliation.discrepancyByCurrency[cur];
            return [
              cur,
              formatMinorUnits(deb, cur),
              formatMinorUnits(cred, cur),
              formatMinorUnits(Math.abs(diff), cur),
              diff === 0 ? 'متوازن 100% (BALANCED)' : 'يوجد فرق محاسبي!',
            ];
          }),
        };
    }
  }, [
    category,
    wallets,
    currencyFilter,
    customers,
    filteredTransactions,
    corpAccount,
    agents,
    merchants,
    smsOutbox,
    smsTemplates,
    externalAdapters,
    webhookEndpoints,
    externalTransfers,
    securityEvents,
    auditLogs,
    reconciliation,
  ]);

  return (
    <div className="space-y-6 animate-rukn-enter">
      {/* Reconciliation Status Banner */}
      <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold flex items-center gap-2 text-[#172C46] dark:text-white">
              <Scale className="w-5 h-5 text-[#C6A66B]" />
              مركز التقارير المؤسسية الشامل ومطابقة القيد المزدوج (10 فئات)
            </h2>
            <p className="text-xs text-[#172C46]/65 dark:text-slate-400">
              تصدير فوري بصيغ PDF وExcel (.xls) وCSV مع التحقق الآلي من توازن جميع قيود دفتر الأستاذ ({ledgerEntries.length} قيد).
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold ${
              reconciliation.balanced
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : 'bg-red-500/15 text-red-700 dark:text-red-300'
            }`}
          >
            <CheckCircle2 className="w-4 h-4" />
            {reconciliation.balanced
              ? 'ميزان المراجعة متوازن 100% (0 قيود غير متزنة)'
              : 'تنبيه محاسبي: يوجد فرق بين المدين والدائن في دفتر الأستاذ'}
          </span>
        </div>

        {/* Category Pills */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
          {REPORT_CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategory(c.id)}
              className={`px-3 py-2 rounded-xl text-xs font-bold text-right transition-colors ${
                category === c.id
                  ? 'bg-[#172C46] text-white'
                  : 'bg-[#F8F7F3] dark:bg-[#0B1523] text-[#172C46]/80 dark:text-slate-300 hover:border-[#C6A66B]'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>

        {/* Filters & Export Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#172C46]/10 dark:border-white/10">
          <div className="flex flex-wrap gap-2 text-xs">
            <select
              value={currencyFilter}
              onChange={(e) => setCurrencyFilter(e.target.value as 'ALL' | Currency)}
              className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
            >
              <option value="ALL">جميع العملات</option>
              <option value="ILS">ILS</option>
              <option value="USD">USD</option>
              <option value="JOD">JOD</option>
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
            >
              <option value="ALL">كل الحالات</option>
              <option value="POSTED">POSTED</option>
              <option value="SETTLED">SETTLED</option>
              <option value="PENDING">PENDING</option>
              <option value="RESERVED">RESERVED</option>
              <option value="REVERSED">REVERSED</option>
              <option value="CANCELLED">CANCELLED</option>
            </select>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
            />
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#C6A66B] text-xs font-bold"
            >
              <Printer className="w-3.5 h-3.5" />
              PDF
            </button>
            <button
              type="button"
              onClick={() =>
                exportSpreadsheetXls(
                  dataset.title,
                  dataset.headers,
                  dataset.rows,
                  `rukn_report_${category.toLowerCase()}`
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Excel (.xls)
            </button>
            <button
              type="button"
              onClick={() =>
                exportGenericCsv(
                  dataset.headers,
                  dataset.rows,
                  `rukn_report_${category.toLowerCase()}`
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#172C46] text-white text-xs font-bold"
            >
              <Download className="w-3.5 h-3.5 text-[#C6A66B]" />
              CSV
            </button>
          </div>
        </div>
      </div>

      {/* Live Preview Table */}
      <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-[#172C46] dark:text-white">{dataset.title}</h3>
          <span className="text-xs font-mono-tabular text-[#C6A66B] font-bold">
            {dataset.rows.length} سجل
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead>
              <tr className="border-b border-[#172C46]/15 dark:border-white/15 text-[#172C46]/65 dark:text-slate-400">
                {dataset.headers.map((h, i) => (
                  <th key={i} className="py-2 px-2.5 whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#172C46]/10 dark:divide-white/10">
              {dataset.rows.slice(0, 60).map((row, rIdx) => (
                <tr key={rIdx} className="hover:bg-[#F8F7F3]/70 dark:hover:bg-white/5">
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="py-2 px-2.5 whitespace-nowrap font-mono-tabular">
                      {String(cell)}
                    </td>
                  ))}
                </tr>
              ))}
              {dataset.rows.length === 0 && (
                <tr>
                  <td colSpan={dataset.headers.length} className="py-8 text-center text-[#172C46]/55">
                    لا توجد بيانات مطابقة للفلاتر المختارة في هذه الفئة.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
