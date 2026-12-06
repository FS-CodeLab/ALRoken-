import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
} from 'lucide-react';
import { AdminRole, Currency, formatMinorUnits } from '../lib/ledgerEngine';
import {
  CustomerAccountDoc,
  LedgerTransactionDoc,
  SMS_OPERATION_META,
  SmsOutboxDoc,
  SmsTemplateDoc,
  SmsTemplateOperationType,
  adminSendTemplateSmsNotification,
  exportTransactionsCsv,
  formatArabicSmsDate,
  getFinancialStatusMeta,
  getSmsDeliveryStatusMeta,
  renderSmsTemplate,
  resolveTemplateForOperation,
  retryLedgerTransactionSms,
} from '../lib/ruknService';
import { countSmsSegments } from '../lib/smsTemplateEngine';

interface AdminFinancialLogPanelProps {
  adminUid: string;
  adminEmail: string;
  adminRole: AdminRole;
  transactions: LedgerTransactionDoc[];
  customers: CustomerAccountDoc[];
  templates: SmsTemplateDoc[];
  smsOutbox: SmsOutboxDoc[];
  onNotice: (n: { ok: boolean; msg: string }) => void;
}

const ALL_OPERATIONS = Object.keys(SMS_OPERATION_META) as SmsTemplateOperationType[];

function formatTxTimestamp(tx: LedgerTransactionDoc): string {
  const d = tx.createdAt?.toDate?.();
  if (!d) return '—';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(
    d.getHours()
  ).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function isCustomerAccountUid(u?: string): boolean {
  return Boolean(u && u !== 'RUKN_CORP' && !u.startsWith('rail_') && !u.startsWith('merch_') && !u.startsWith('agent_'));
}

function statusToneBadgeClass(tone: 'success' | 'warning' | 'danger' | 'neutral'): string {
  switch (tone) {
    case 'success':
      return 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25';
    case 'warning':
      return 'bg-amber-500/12 text-amber-800 dark:text-amber-300 border-amber-500/25';
    case 'danger':
      return 'bg-red-500/12 text-red-700 dark:text-red-300 border-red-500/25';
    default:
      return 'bg-slate-500/10 text-[#172C46]/70 dark:text-slate-300 border-[#172C46]/15 dark:border-white/15';
  }
}

function formatPrePostPair(
  beforeMinor: number | undefined,
  afterMinor: number | undefined,
  currency: Currency
): { beforeText: string; afterText: string; hasValues: boolean } {
  const hasBefore = typeof beforeMinor === 'number';
  const hasAfter = typeof afterMinor === 'number';
  if (!hasBefore && !hasAfter) {
    return { beforeText: '—', afterText: '—', hasValues: false };
  }
  return {
    beforeText: hasBefore ? formatMinorUnits(beforeMinor!, currency) : '—',
    afterText: hasAfter ? formatMinorUnits(afterMinor!, currency) : '—',
    hasValues: true,
  };
}

export const AdminFinancialLogPanel: React.FC<AdminFinancialLogPanelProps> = ({
  adminUid,
  adminEmail,
  adminRole,
  transactions,
  customers,
  templates,
  smsOutbox,
  onNotice,
}) => {
  const [search, setSearch] = useState('');
  const [finFilter, setFinFilter] = useState<'ALL' | 'SUCCESS' | 'REVERSED' | 'PENDING'>('ALL');
  const [smsFilter, setSmsFilter] = useState<'ALL' | 'FAILED_ANY' | 'SENT_ALL' | 'PENDING_ANY'>('ALL');
  const [retryingKey, setRetryingKey] = useState<string | null>(null);

  // Direct Template Notification Dispatcher State
  const [notifTargetUid, setNotifTargetUid] = useState('');
  const [notifOp, setNotifOp] = useState<SmsTemplateOperationType>('AID_ENTITLEMENT_NOTICE');
  const [notifTemplateId, setNotifTemplateId] = useState('');
  const [notifAmount, setNotifAmount] = useState('250.00 ₪');
  const [notifBalance, setNotifBalance] = useState('');
  const [notifTxNum, setNotifTxNum] = useState('');
  const [notifUseCustomText, setNotifUseCustomText] = useState(false);
  const [notifCustomBody, setNotifCustomBody] = useState('');
  const [sendingNotif, setSendingNotif] = useState(false);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.uid === notifTargetUid) || null,
    [customers, notifTargetUid]
  );

  const opTemplates = useMemo(
    () => templates.filter((t) => t.operationType === notifOp && t.enabled),
    [templates, notifOp]
  );

  const activeTemplateForDispatch = useMemo(() => {
    if (notifTemplateId) {
      const explicit = opTemplates.find((t) => t.templateId === notifTemplateId);
      if (explicit) return explicit;
    }
    return resolveTemplateForOperation(templates, notifOp);
  }, [templates, opTemplates, notifOp, notifTemplateId]);

  const dispatchPreviewVars = useMemo(
    () => ({
      beneficiaryName: selectedCustomer?.displayName || 'المستفيد المحدد',
      familyNumber: selectedCustomer?.accountNumber || '—',
      nationalId: '—',
      amount: notifAmount.trim() || '—',
      currentBalance: notifBalance.trim() || '—',
      senderName: 'إدارة محفظة الركن',
      date: formatArabicSmsDate(new Date()),
      movementNumber: notifTxNum.trim() || `NOTIF-${String(Date.now()).slice(-6)}`,
      transactionNumber: notifTxNum.trim() || `REQ-${String(Date.now()).slice(-6)}`,
    }),
    [selectedCustomer, notifAmount, notifBalance, notifTxNum]
  );

  const dispatchPreviewText = useMemo(() => {
    const raw = notifUseCustomText ? notifCustomBody : activeTemplateForDispatch.body;
    return renderSmsTemplate(raw || '', dispatchPreviewVars);
  }, [notifUseCustomText, notifCustomBody, activeTemplateForDispatch, dispatchPreviewVars]);

  const dispatchSegments = useMemo(() => countSmsSegments(dispatchPreviewText), [dispatchPreviewText]);

  const filteredTxs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (finFilter === 'SUCCESS' && !['POSTED', 'SETTLED', 'CASH_PAID'].includes(tx.status)) return false;
      if (finFilter === 'REVERSED' && !['REVERSED', 'CANCELLED', 'DISPUTED', 'EXPIRED'].includes(tx.status)) return false;
      if (finFilter === 'PENDING' && !['CREATED', 'PENDING', 'RESERVED', 'APPROVED'].includes(tx.status)) return false;

      if (smsFilter === 'FAILED_ANY' && tx.senderSmsStatus !== 'FAILED' && tx.recipientSmsStatus !== 'FAILED') {
        return false;
      }
      if (
        smsFilter === 'SENT_ALL' &&
        !(tx.senderSmsStatus === 'SENT' || !isCustomerAccountUid(tx.senderUid)) &&
        !(tx.recipientSmsStatus === 'SENT' || !isCustomerAccountUid(tx.recipientUid))
      ) {
        return false;
      }
      if (
        smsFilter === 'PENDING_ANY' &&
        !['QUEUED', 'SENDING', 'RETRYING'].includes(tx.senderSmsStatus || '') &&
        !['QUEUED', 'SENDING', 'RETRYING'].includes(tx.recipientSmsStatus || '')
      ) {
        return false;
      }

      if (q) {
        const hay = `${tx.referenceNumber} ${tx.txId} ${tx.senderName || ''} ${tx.recipientName || ''} ${tx.note || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [transactions, finFilter, smsFilter, search]);

  const stats = useMemo(() => {
    const financialOk = transactions.filter((t) => ['POSTED', 'SETTLED', 'CASH_PAID'].includes(t.status)).length;
    const senderSent = transactions.filter((t) => t.senderSmsStatus === 'SENT').length;
    const senderFailed = transactions.filter((t) => t.senderSmsStatus === 'FAILED').length;
    const benSent = transactions.filter((t) => t.recipientSmsStatus === 'SENT').length;
    const benFailed = transactions.filter((t) => t.recipientSmsStatus === 'FAILED').length;
    return { total: transactions.length, financialOk, senderSent, senderFailed, benSent, benFailed };
  }, [transactions]);

  const handleRetrySms = async (tx: LedgerTransactionDoc, side: 'SENDER' | 'BENEFICIARY') => {
    const key = `${tx.txId}:${side}`;
    setRetryingKey(key);
    try {
      const res = await retryLedgerTransactionSms({
        tx,
        side,
        adminUid,
        adminEmail,
        adminRole,
      });
      if (res.ok) {
        onNotice({
          ok: true,
          msg: `تمت إعادة إرسال رسالة ${side === 'SENDER' ? 'المرسل' : 'المستفيد'} للحركة ${tx.referenceNumber} بنجاح دون المساس بالأرصدة المالية.`,
        });
      } else {
        onNotice({
          ok: false,
          msg: `تعذر إرسال رسالة ${side === 'SENDER' ? 'المرسل' : 'المستفيد'} (${tx.referenceNumber}): ${res.error || 'خطأ في البوابة'}`,
        });
      }
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'تعذر إعادة محاولة الإرسال' });
    } finally {
      setRetryingKey(null);
    }
  };

  const handleSendDirectTemplateSms = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer) {
      onNotice({ ok: false, msg: 'يرجى اختيار المستفيد المستهدف أولاً' });
      return;
    }
    setSendingNotif(true);
    try {
      const res = await adminSendTemplateSmsNotification({
        targetUid: selectedCustomer.uid,
        targetName: selectedCustomer.displayName,
        operationType: notifOp,
        templateId: notifUseCustomText ? undefined : activeTemplateForDispatch.templateId,
        customMessage: notifUseCustomText ? notifCustomBody : undefined,
        variables: dispatchPreviewVars,
        adminUid,
        adminEmail,
        adminRole,
      });
      if (res.ok) {
        onNotice({
          ok: true,
          msg: `تم إرسال إشعار «${SMS_OPERATION_META[notifOp].shortLabelAr}» إلى ${selectedCustomer.displayName} بنجاح (#${res.messageId || res.msgId})`,
        });
      } else {
        onNotice({ ok: false, msg: res.error || 'فشل إرسال الإشعار للمستفيد' });
      }
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل إرسال الإشعار' });
    } finally {
      setSendingNotif(false);
    }
  };

  return (
    <div className="space-y-6 animate-rukn-enter">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-4">
          <div className="text-xs text-[#172C46]/60 dark:text-slate-400">إجمالي الحركات المالية</div>
          <div className="text-xl font-bold font-mono-tabular text-[#172C46] dark:text-white mt-1">{stats.total}</div>
        </div>
        <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-4">
          <div className="text-xs text-[#172C46]/60 dark:text-slate-400">الحركات المالية الناجحة</div>
          <div className="text-xl font-bold font-mono-tabular text-emerald-700 dark:text-emerald-300 mt-1">
            {stats.financialOk}
          </div>
        </div>
        <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-4">
          <div className="text-xs text-[#172C46]/60 dark:text-slate-400">إشعارات المرسل (نجح / فشل)</div>
          <div className="text-base font-bold font-mono-tabular mt-1" dir="ltr">
            <span className="text-emerald-700 dark:text-emerald-300">{stats.senderSent}</span>
            {' / '}
            <span className="text-red-700 dark:text-red-300">{stats.senderFailed}</span>
          </div>
        </div>
        <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-4">
          <div className="text-xs text-[#172C46]/60 dark:text-slate-400">إشعارات المستفيد (نجح / فشل)</div>
          <div className="text-base font-bold font-mono-tabular mt-1" dir="ltr">
            <span className="text-emerald-700 dark:text-emerald-300">{stats.benSent}</span>
            {' / '}
            <span className="text-red-700 dark:text-red-300">{stats.benFailed}</span>
          </div>
        </div>
      </div>

      {/* Main Ledger + Dual SMS Status Table */}
      <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[#172C46] dark:text-white flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-[#C6A66B]" />
              سجل الحركات المالية وحالة إشعارات SMS للطرفين
            </h2>
            <p className="text-xs text-[#172C46]/65 dark:text-slate-400">
              توثيق مستقل للعملية المالية والأرصدة قبل/بعد التحويل وحالة رسالة كل طرف — إعادة الإرسال لا تؤثر نهائياً على الأرصدة.
            </p>
          </div>
          <button
            type="button"
            onClick={() => exportTransactionsCsv(filteredTxs)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 text-xs font-bold hover:bg-[#F8F7F3] dark:hover:bg-white/5"
          >
            <Download className="w-4 h-4 text-[#C6A66B]" />
            تصدير السجل CSV
          </button>
        </div>

        {/* Search & Filters */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[#172C46]/45 dark:text-slate-400 absolute right-3 top-2.5" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث برقم الحركة، المرسل، المستفيد..."
              className="w-full pr-9 pl-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
            />
          </div>
          <select
            value={finFilter}
            onChange={(e) => setFinFilter(e.target.value as typeof finFilter)}
            className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
          >
            <option value="ALL">كل الحالات المالية</option>
            <option value="SUCCESS">العمليات المالية الناجحة فقط</option>
            <option value="PENDING">قيد التنفيذ / الحجز</option>
            <option value="REVERSED">الملغاة / المعكوسة</option>
          </select>
          <select
            value={smsFilter}
            onChange={(e) => setSmsFilter(e.target.value as typeof smsFilter)}
            className="px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
          >
            <option value="ALL">كل حالات إشعارات SMS</option>
            <option value="FAILED_ANY">تحتاج متابعة (فشل إرسال رسالة)</option>
            <option value="PENDING_ANY">رسائل قيد الإرسال / إعادة المحاولة</option>
            <option value="SENT_ALL">الرسائل المرسلة بنجاح</option>
          </select>
        </div>

        {/* Table */}
        <div className="overflow-x-auto border border-[#172C46]/10 dark:border-white/10 rounded-xl">
          <table className="w-full text-right text-xs border-collapse min-w-[1120px]">
            <thead className="bg-[#F8F7F3] dark:bg-[#0B1523] text-[#172C46]/75 dark:text-slate-300 border-b border-[#172C46]/10 dark:border-white/10">
              <tr>
                <th className="py-3 px-3 font-bold">رقم الحركة</th>
                <th className="py-3 px-3 font-bold">اسم المرسل</th>
                <th className="py-3 px-3 font-bold">اسم المستفيد</th>
                <th className="py-3 px-3 font-bold">المبلغ المحوّل</th>
                <th className="py-3 px-3 font-bold">رصيد المرسل (قبل / بعد)</th>
                <th className="py-3 px-3 font-bold">رصيد المستفيد (قبل / بعد)</th>
                <th className="py-3 px-3 font-bold">تاريخ العملية</th>
                <th className="py-3 px-3 font-bold">حالة العملية المالية</th>
                <th className="py-3 px-3 font-bold">رسالة المرسل</th>
                <th className="py-3 px-3 font-bold">رسالة المستفيد</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#172C46]/10 dark:divide-white/10">
              {filteredTxs.slice(0, 100).map((tx) => {
                const finMeta = getFinancialStatusMeta(tx.status);
                const senderSmsMeta = getSmsDeliveryStatusMeta(tx.senderSmsStatus);
                const benSmsMeta = getSmsDeliveryStatusMeta(tx.recipientSmsStatus);
                const senderBal = formatPrePostPair(tx.senderBalanceBeforeMinor, tx.senderBalanceAfterMinor, tx.currency);
                const benBal = formatPrePostPair(
                  tx.recipientBalanceBeforeMinor,
                  tx.recipientBalanceAfterMinor,
                  tx.currency
                );
                const canRetrySender = isCustomerAccountUid(tx.senderUid);
                const canRetryBen = isCustomerAccountUid(tx.recipientUid);

                return (
                  <tr key={tx.txId} className="hover:bg-[#F8F7F3]/60 dark:hover:bg-white/[0.02] align-top">
                    <td className="py-3 px-3">
                      <div className="font-mono-tabular font-bold text-[#172C46] dark:text-white" dir="ltr">
                        {tx.referenceNumber}
                      </div>
                      <div className="text-[10px] text-[#172C46]/55 dark:text-slate-400">{tx.type}</div>
                    </td>

                    <td className="py-3 px-3 font-semibold text-[#172C46] dark:text-slate-100">
                      {tx.senderName || tx.senderUid}
                    </td>

                    <td className="py-3 px-3 font-semibold text-[#172C46] dark:text-slate-100">
                      {tx.recipientName || tx.recipientUid}
                    </td>

                    <td className="py-3 px-3 font-mono-tabular font-bold text-[#172C46] dark:text-white" dir="ltr">
                      <div>{formatMinorUnits(tx.amountMinor, tx.currency)}</div>
                      {tx.feeMinor > 0 && (
                        <div className="text-[10px] font-normal text-[#172C46]/60 dark:text-slate-400">
                          Fee: {formatMinorUnits(tx.feeMinor, tx.currency)}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-3 font-mono-tabular text-[11px]" dir="ltr">
                      {senderBal.hasValues ? (
                        <div>
                          <div className="text-[#172C46]/60 dark:text-slate-400">قبل: {senderBal.beforeText}</div>
                          <div className="font-bold text-[#172C46] dark:text-white">بعد: {senderBal.afterText}</div>
                        </div>
                      ) : (
                        <span className="text-[#172C46]/45 dark:text-slate-500">—</span>
                      )}
                    </td>

                    <td className="py-3 px-3 font-mono-tabular text-[11px]" dir="ltr">
                      {benBal.hasValues ? (
                        <div>
                          <div className="text-[#172C46]/60 dark:text-slate-400">قبل: {benBal.beforeText}</div>
                          <div className="font-bold text-emerald-700 dark:text-emerald-300">بعد: {benBal.afterText}</div>
                        </div>
                      ) : (
                        <span className="text-[#172C46]/45 dark:text-slate-500">—</span>
                      )}
                    </td>

                    <td className="py-3 px-3 font-mono-tabular text-[11px] text-[#172C46]/70 dark:text-slate-300" dir="ltr">
                      {formatTxTimestamp(tx)}
                    </td>

                    <td className="py-3 px-3">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-bold ${statusToneBadgeClass(
                          finMeta.tone
                        )}`}
                      >
                        {finMeta.tone === 'success' && <CheckCircle2 className="w-3 h-3" />}
                        {finMeta.tone === 'danger' && <ShieldAlert className="w-3 h-3" />}
                        {finMeta.labelAr}
                      </span>
                    </td>

                    {/* Sender SMS Status & Retry */}
                    <td className="py-3 px-3 space-y-1.5">
                      <span
                        className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold ${statusToneBadgeClass(
                          senderSmsMeta.tone
                        )}`}
                      >
                        {senderSmsMeta.labelAr}
                      </span>
                      {tx.senderSmsError && (
                        <div className="text-[10px] text-red-700 dark:text-red-300 max-w-[160px] leading-snug">
                          {tx.senderSmsError}
                        </div>
                      )}
                      {canRetrySender && (
                        <div>
                          <button
                            type="button"
                            disabled={retryingKey === `${tx.txId}:SENDER`}
                            onClick={() => handleRetrySms(tx, 'SENDER')}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#172C46]/20 dark:border-white/20 bg-[#F8F7F3] dark:bg-[#0B1523] hover:border-[#C6A66B] text-[10px] font-bold disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`w-3 h-3 ${retryingKey === `${tx.txId}:SENDER` ? 'animate-spin' : ''}`}
                            />
                            إعادة محاولة الإرسال
                          </button>
                        </div>
                      )}
                    </td>

                    {/* Beneficiary SMS Status & Retry */}
                    <td className="py-3 px-3 space-y-1.5">
                      <span
                        className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold ${statusToneBadgeClass(
                          benSmsMeta.tone
                        )}`}
                      >
                        {benSmsMeta.labelAr}
                      </span>
                      {tx.recipientSmsError && (
                        <div className="text-[10px] text-red-700 dark:text-red-300 max-w-[160px] leading-snug">
                          {tx.recipientSmsError}
                        </div>
                      )}
                      {canRetryBen && (
                        <div>
                          <button
                            type="button"
                            disabled={retryingKey === `${tx.txId}:BENEFICIARY`}
                            onClick={() => handleRetrySms(tx, 'BENEFICIARY')}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#172C46]/20 dark:border-white/20 bg-[#F8F7F3] dark:bg-[#0B1523] hover:border-[#C6A66B] text-[10px] font-bold disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`w-3 h-3 ${retryingKey === `${tx.txId}:BENEFICIARY` ? 'animate-spin' : ''}`}
                            />
                            إعادة محاولة الإرسال
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}

              {filteredTxs.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-xs text-[#172C46]/55 dark:text-slate-400">
                    لا توجد حركات مالية مطابقة لمعايير البحث الحالية.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Direct Template Notification Dispatcher */}
      <form
        onSubmit={handleSendDirectTemplateSms}
        className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-4"
      >
        <div>
          <h3 className="text-base font-bold text-[#172C46] dark:text-white flex items-center gap-2">
            <MessageSquare className="w-5 h-5 text-[#C6A66B]" />
            إرسال إشعار رسمي باستخدام القوالب (استحقاق مساعدة / تغيير حالة طلب / إشعار مخصص)
          </h3>
          <p className="text-xs text-[#172C46]/65 dark:text-slate-400">
            إرسال رسالة SMS موثقة لمستفيد محدد مع تعويض المتغيرات تلقائياً وتسجيلها في صندوق الصادر وتدقيق الإدارة.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold mb-1">المستفيد المستهدف</label>
            <select
              value={notifTargetUid}
              required
              onChange={(e) => setNotifTargetUid(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
            >
              <option value="">اختر مستفيداً...</option>
              {customers.map((c) => (
                <option key={c.uid} value={c.uid}>
                  {c.displayName} ({c.accountNumber})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">نوع الإشعار / القالب</label>
            <select
              value={notifOp}
              onChange={(e) => {
                setNotifOp(e.target.value as SmsTemplateOperationType);
                setNotifTemplateId('');
              }}
              className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
            >
              {ALL_OPERATIONS.map((op) => (
                <option key={op} value={op}>
                  {SMS_OPERATION_META[op].labelAr}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">القالب المعتمد</label>
            <select
              value={notifTemplateId || activeTemplateForDispatch.templateId}
              disabled={notifUseCustomText}
              onChange={(e) => setNotifTemplateId(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs disabled:opacity-50"
            >
              {opTemplates.length === 0 && (
                <option value={activeTemplateForDispatch.templateId}>{activeTemplateForDispatch.name}</option>
              )}
              {opTemplates.map((t) => (
                <option key={t.templateId} value={t.templateId}>
                  {t.name} {t.isDefault ? '(الافتراضي)' : ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold mb-1">قيمة المبلغ (لمتغير {'{المبلغ}'})</label>
            <input
              value={notifAmount}
              onChange={(e) => setNotifAmount(e.target.value)}
              placeholder="250.00 ₪"
              className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">الرصيد الحالي (اختياري لمتغير {'{الرصيد_الحالي}'})</label>
            <input
              value={notifBalance}
              onChange={(e) => setNotifBalance(e.target.value)}
              placeholder="1,200.00 ₪"
              className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">رقم المعاملة / الحركة (اختياري)</label>
            <input
              value={notifTxNum}
              onChange={(e) => setNotifTxNum(e.target.value)}
              placeholder="RKN-2026-..."
              className="w-full px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-mono-tabular"
            />
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
          <input
            type="checkbox"
            checked={notifUseCustomText}
            onChange={(e) => {
              setNotifUseCustomText(e.target.checked);
              if (e.target.checked && !notifCustomBody) {
                setNotifCustomBody(activeTemplateForDispatch.body);
              }
            }}
          />
          <span>تخصيص نص الرسالة يدوياً لهذه المرة فقط (دون تعديل القالب المحفوظ)</span>
        </label>

        {notifUseCustomText && (
          <textarea
            rows={3}
            maxLength={480}
            value={notifCustomBody}
            onChange={(e) => setNotifCustomBody(e.target.value)}
            className="w-full p-3 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
          />
        )}

        <div className="bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 rounded-xl p-4 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-[#172C46]/65 dark:text-slate-400">
            <span className="font-bold">معاينة نص الرسالة الفعلي قبل الإرسال</span>
            <span className="font-mono-tabular" dir="ltr">
              {dispatchSegments.charCount} ch · {dispatchSegments.segments} SMS
            </span>
          </div>
          <div className="text-xs leading-relaxed text-[#172C46] dark:text-slate-100">{dispatchPreviewText}</div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={sendingNotif || !selectedCustomer}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#172C46] text-white text-xs font-bold hover:bg-[#1f3b5c] disabled:opacity-50"
          >
            <Send className="w-4 h-4 text-[#C6A66B]" />
            {sendingNotif ? 'جارٍ الإرسال عبر TweetSMS...' : 'إرسال الإشعار للمستفيد'}
          </button>
        </div>
      </form>

      {/* Latest Outbox Dispatches */}
      <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 space-y-3">
        <h3 className="text-sm font-bold text-[#172C46] dark:text-white">
          أحدث رسائل صندوق الصادر ({smsOutbox.length})
        </h3>
        <div className="max-h-64 overflow-y-auto divide-y divide-[#172C46]/10 dark:divide-white/10 text-xs">
          {smsOutbox.slice(0, 40).map((m) => {
            const meta = getSmsDeliveryStatusMeta(m.status);
            return (
              <div key={m.msgId} className="py-2.5 flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1 max-w-2xl">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${statusToneBadgeClass(meta.tone)}`}>
                      {meta.labelAr}
                    </span>
                    <span className="font-bold text-[#172C46] dark:text-white">
                      {m.templateName || m.purpose}
                    </span>
                    {m.recipientRole && (
                      <span className="text-[10px] text-[#172C46]/60 dark:text-slate-400">
                        ({m.recipientRole === 'SENDER' ? 'للمرسل' : m.recipientRole === 'BENEFICIARY' ? 'للمستفيد' : 'للمستخدم'})
                      </span>
                    )}
                    <span className="font-mono-tabular text-[11px]" dir="ltr">
                      {m.maskedRecipient}
                    </span>
                  </div>
                  <div className="text-[#172C46]/75 dark:text-slate-300">{m.messagePreview}</div>
                  {m.errorMessage && <div className="text-[11px] text-red-600 dark:text-red-400">{m.errorMessage}</div>}
                </div>
                <div className="font-mono-tabular text-[11px] text-[#172C46]/60 dark:text-slate-400 text-left" dir="ltr">
                  <div>Attempts: {m.attempts || 0}</div>
                  {m.providerMessageId && <div>ID: #{m.providerMessageId}</div>}
                </div>
              </div>
            );
          })}
          {smsOutbox.length === 0 && (
            <p className="py-6 text-center text-[#172C46]/55 dark:text-slate-400">لا توجد رسائل صادر مسجلة بعد.</p>
          )}
        </div>
      </div>
    </div>
  );
};
