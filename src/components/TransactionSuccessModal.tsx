import React, { useEffect, useState } from 'react';
import {
  BookmarkCheck,
  BookmarkPlus,
  Check,
  Copy,
  Download,
  Share2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { formatMinorUnits } from '../lib/ledgerEngine';
import {
  ConfirmedTransactionReceipt,
  downloadOfficialReceiptPdf,
  formatReceiptTimestampAr,
  generateOfficialReceiptPdfBlob,
} from '../lib/receiptPdf';
import { logReceiptPdfDownloadAudit, saveConfirmedReceiptToAccount } from '../lib/ruknService';

interface TransactionSuccessModalProps {
  receipt: ConfirmedTransactionReceipt | null;
  actorEmail?: string;
  onClose: () => void;
  onReceiptSaved?: (txId: string) => void;
}

export const TransactionSuccessModal: React.FC<TransactionSuccessModalProps> = ({
  receipt,
  actorEmail,
  onClose,
  onReceiptSaved,
}) => {
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [savingReceipt, setSavingReceipt] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const [actionNotice, setActionNotice] = useState<{ ok: boolean; msg: string } | null>(null);
  const confettiCanvasRef = React.useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (receipt) {
      setIsSaved(Boolean(receipt.alreadySaved));
      setActionNotice(null);
      setCopiedId(false);
    }
  }, [receipt]);

  useEffect(() => {
    if (!receipt || typeof window === 'undefined') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const canvas = confettiCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const colors = ['#C6A66B', '#16865D', '#34D399', '#DFC690', '#FFFFFF'];
    const particles = Array.from({ length: 68 }, () => ({
      x: canvas.width / 2 + (Math.random() - 0.5) * 180,
      y: canvas.height * 0.28 + (Math.random() - 0.5) * 40,
      vx: (Math.random() - 0.5) * 10,
      vy: -Math.random() * 9 - 2,
      size: 5 + Math.random() * 5,
      rot: Math.random() * Math.PI * 2,
      vRot: (Math.random() - 0.5) * 0.22,
      color: colors[Math.floor(Math.random() * colors.length)],
      alpha: 1,
    }));

    let rafId = 0;
    let frame = 0;
    const step = () => {
      frame += 1;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      let alive = false;
      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.28;
        p.vx *= 0.99;
        p.rot += p.vRot;
        if (frame > 48) p.alpha = Math.max(0, p.alpha - 0.025);
        if (p.alpha > 0 && p.y < canvas.height + 20) {
          alive = true;
          ctx.save();
          ctx.globalAlpha = p.alpha;
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.65);
          ctx.restore();
        }
      }
      if (alive && frame < 110) {
        rafId = requestAnimationFrame(step);
      } else {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    };
    rafId = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(rafId);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    };
  }, [receipt]);

  useEffect(() => {
    if (!receipt) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [receipt, onClose]);

  if (!receipt) return null;

  const feeCurrency = receipt.sourceCurrency || receipt.currency;
  const totalCurrency = receipt.sourceCurrency || receipt.currency;

  const handleCopyTxId = () => {
    navigator.clipboard?.writeText(`${receipt.referenceNumber} (${receipt.txId})`);
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 2000);
  };

  const handleDownloadPdf = async () => {
    if (downloadingPdf) return;
    setDownloadingPdf(true);
    setActionNotice(null);
    try {
      const filename = await downloadOfficialReceiptPdf(receipt);
      await logReceiptPdfDownloadAudit({
        uid: receipt.uid,
        actorEmail,
        txId: receipt.txId,
        receiptNumber: receipt.receiptNumber,
      });
      setActionNotice({
        ok: true,
        msg: `تم تنزيل الإيصال الرسمي بصيغة PDF (${filename})`,
      });
    } catch (err) {
      setActionNotice({
        ok: false,
        msg: err instanceof Error ? err.message : 'تعذر إنشاء ملف PDF للإيصال',
      });
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleSaveReceipt = async () => {
    if (savingReceipt || isSaved) return;
    setSavingReceipt(true);
    setActionNotice(null);
    try {
      const res = await saveConfirmedReceiptToAccount({
        receipt,
        actorEmail,
      });
      setIsSaved(true);
      onReceiptSaved?.(receipt.txId);
      setActionNotice({
        ok: true,
        msg: res.alreadySaved
          ? 'هذا الإيصال محفوظ مسبقاً في سجل عملياتك ولا يمكن تكراره.'
          : 'تم حفظ نسخة رسمية من الإيصال داخل سجل عملياتك بنجاح.',
      });
    } catch (err) {
      setActionNotice({
        ok: false,
        msg: err instanceof Error ? err.message : 'تعذر حفظ الإيصال في قاعدة البيانات',
      });
    } finally {
      setSavingReceipt(false);
    }
  };

  const handleShareReceipt = async () => {
    try {
      const summaryText = [
        'محفظة الركن المالية | AL RUKN WALLET',
        'تمت الحوالة المالية بنجاح',
        `رقم العملية: ${receipt.txId}`,
        `المرجع: ${receipt.referenceNumber}`,
        `المستفيد: ${receipt.beneficiaryName} (${receipt.maskedBeneficiaryAccount})`,
        `المبلغ: ${formatMinorUnits(receipt.amountMinor, receipt.currency)}`,
        `إجمالي المخصوم: ${formatMinorUnits(receipt.totalDebitMinor, totalCurrency)}`,
        `التاريخ: ${formatReceiptTimestampAr(receipt.executedAtIso)}`,
        `الحالة: ${receipt.statusLabel}`,
      ].join('\n');

      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        const { blob, filename } = await generateOfficialReceiptPdfBlob(receipt);
        const file = new File([blob], filename, { type: 'application/pdf' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({
            title: `إيصال الركن ${receipt.referenceNumber}`,
            text: summaryText,
            files: [file],
          });
          return;
        }
        await navigator.share({
          title: `إيصال الركن ${receipt.referenceNumber}`,
          text: summaryText,
        });
        return;
      }

      await navigator.clipboard?.writeText(summaryText);
      setActionNotice({ ok: true, msg: 'تم نسخ ملخص الإيصال الرسمي للمشاركة.' });
    } catch {
      // User cancelled share sheet
    }
  };

  return (
    <div
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-labelledby="rukn-success-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-[#07111E]/75 backdrop-blur-sm animate-rukn-backdrop no-print"
    >
      <canvas
        ref={confettiCanvasRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[51] w-full h-full"
      />
      <div className="relative z-[52] w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-2xl border border-[#C6A66B]/45 bg-[#F8F7F3]/95 dark:bg-[#0F1E32]/92 backdrop-blur-xl text-[#172C46] dark:text-slate-100 shadow-[0_28px_72px_-16px_rgba(10,20,34,0.65),0_0_42px_-10px_rgba(198,166,107,0.38)] animate-rukn-modal">
        {/* Royal Navy Dark Header + Animated Success Mark */}
        <div className="relative overflow-hidden bg-gradient-to-br from-[#0F1E32] via-[#172C46] to-[#1D3656] px-6 pt-5 pb-6 text-white border-b border-[#C6A66B]/35">
          {/* Top Brand & Close Row */}
          <div className="flex items-center justify-between gap-3 mb-5">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#C6A66B]/15 border border-[#C6A66B]/50 flex items-center justify-center shrink-0">
                <svg viewBox="0 0 28 28" className="w-5 h-5" fill="none" aria-hidden="true">
                  <path
                    d="M7 22V12a7 7 0 0 1 14 0v10"
                    stroke="#C6A66B"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                  />
                  <circle cx="14" cy="14" r="2.4" fill="#DFC690" />
                </svg>
              </div>
              <div>
                <div className="text-xs font-extrabold tracking-wide text-white leading-tight">
                  محفظة الركن المالية
                </div>
                <div className="text-[10px] font-mono-tabular tracking-[0.16em] text-[#C6A66B] uppercase">
                  AL RUKN WALLET
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleShareReceipt}
                title="مشاركة الإيصال"
                className="w-9 h-9 rounded-xl border border-white/15 bg-white/5 hover:bg-white/15 flex items-center justify-center text-white/80 hover:text-[#C6A66B] transition-colors"
              >
                <Share2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="إغلاق النافذة"
                className="w-9 h-9 rounded-xl border border-white/15 bg-white/5 hover:bg-white/15 flex items-center justify-center text-white/80 hover:text-white transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Animated Green Success Checkmark */}
          <div className="flex flex-col items-center text-center">
            <div className="relative mb-3.5 animate-rukn-check-ring">
              <div className="w-20 h-20 rounded-2xl bg-emerald-500/18 border-2 border-emerald-400/75 flex items-center justify-center shadow-[0_0_28px_rgba(16,185,129,0.35)]">
                <svg viewBox="0 0 40 40" className="w-11 h-11" fill="none" aria-hidden="true">
                  <path
                    d="M10 20.5L16.8 27.5L30.5 13"
                    stroke="#34D399"
                    strokeWidth="4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="animate-rukn-check-stroke"
                  />
                </svg>
              </div>
            </div>

            <h2 id="rukn-success-modal-title" className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
              تمت الحوالة المالية بنجاح
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-slate-200/85">
              تم تنفيذ معاملتك المالية بنجاح.
            </p>

            {/* Primary Confirmed Amount */}
            <div className="mt-4 pt-3.5 border-t border-white/12 w-full flex flex-col items-center">
              <span className="text-[11px] font-semibold text-[#C6A66B]">المبلغ المحوّل المعتمد</span>
              <div className="mt-0.5 text-3xl sm:text-4xl font-bold text-white font-mono-tabular" dir="ltr">
                {formatMinorUnits(receipt.amountMinor, receipt.currency)}
              </div>
              <div className="mt-1 text-xs text-emerald-300 font-semibold flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{receipt.channelLabel}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Receipt Details Ledger */}
        <div className="p-5 sm:p-6 space-y-4">
          <div className="divide-y divide-[#172C46]/10 dark:divide-white/10 text-xs sm:text-sm">
            <div className="py-2.5 flex items-center justify-between gap-3">
              <span className="text-[#172C46]/70 dark:text-slate-300 font-medium">رقم العملية (Transaction ID)</span>
              <div className="flex items-center gap-1.5 font-mono-tabular font-bold text-[#172C46] dark:text-white" dir="ltr">
                <span className="truncate max-w-[190px] sm:max-w-[240px]" title={receipt.txId}>
                  {receipt.txId}
                </span>
                <button
                  type="button"
                  onClick={handleCopyTxId}
                  title="نسخ رقم العملية"
                  className="p-1 rounded-lg hover:bg-[#172C46]/10 dark:hover:bg-white/10 text-[#C6A66B] transition-colors"
                >
                  {copiedId ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            <div className="py-2.5 flex items-center justify-between gap-3">
              <span className="text-[#172C46]/70 dark:text-slate-300 font-medium">رقم المرجع الرسمي</span>
              <span className="font-mono-tabular font-semibold text-[#172C46] dark:text-slate-100" dir="ltr">
                {receipt.referenceNumber}
              </span>
            </div>

            {receipt.externalTxId && (
              <div className="py-2.5 flex items-center justify-between gap-3">
                <span className="text-[#172C46]/70 dark:text-slate-300 font-medium">مرجع البوابة الشريكة (API)</span>
                <span className="font-mono-tabular font-semibold text-[#A6864B] dark:text-[#C6A66B]" dir="ltr">
                  {receipt.externalTxId}
                </span>
              </div>
            )}

            <div className="py-2.5 flex items-center justify-between gap-3">
              <span className="text-[#172C46]/70 dark:text-slate-300 font-medium">اسم المستفيد</span>
              <span className="font-bold text-[#172C46] dark:text-white text-left">{receipt.beneficiaryName}</span>
            </div>

            <div className="py-2.5 flex items-center justify-between gap-3">
              <span className="text-[#172C46]/70 dark:text-slate-300 font-medium">حساب / محفظة المستفيد</span>
              <span className="font-mono-tabular font-semibold text-[#172C46] dark:text-slate-200" dir="ltr">
                {receipt.maskedBeneficiaryAccount}
              </span>
            </div>

            <div className="py-2.5 flex items-center justify-between gap-3">
              <span className="text-[#172C46]/70 dark:text-slate-300 font-medium">المبلغ المحوّل</span>
              <span className="font-mono-tabular font-bold text-[#172C46] dark:text-white" dir="ltr">
                {formatMinorUnits(receipt.amountMinor, receipt.currency)}
              </span>
            </div>

            <div className="py-2.5 flex items-center justify-between gap-3">
              <span className="text-[#172C46]/70 dark:text-slate-300 font-medium">رسوم الحوالة</span>
              <span className="font-mono-tabular font-semibold text-[#172C46]/85 dark:text-slate-200" dir="ltr">
                {receipt.feeMinor > 0 ? formatMinorUnits(receipt.feeMinor, feeCurrency) : '0.00 (بدون رسوم)'}
              </span>
            </div>

            <div className="py-3 px-3 my-1 rounded-xl bg-[#C6A66B]/12 dark:bg-[#C6A66B]/15 border border-[#C6A66B]/30 flex items-center justify-between gap-3">
              <span className="font-bold text-[#172C46] dark:text-[#DFC690]">إجمالي المبلغ المخصوم</span>
              <span className="font-mono-tabular text-base font-extrabold text-[#172C46] dark:text-[#DFC690]" dir="ltr">
                {formatMinorUnits(receipt.totalDebitMinor, totalCurrency)}
              </span>
            </div>

            {typeof receipt.remainingBalanceAfterMinor === 'number' && (
              <div className="py-2.5 flex items-center justify-between gap-3">
                <span className="text-[#172C46]/70 dark:text-slate-300 font-medium">الرصيد المتبقي بعد التحويل</span>
                <span className="font-mono-tabular font-bold text-[#172C46] dark:text-emerald-300" dir="ltr">
                  {formatMinorUnits(
                    receipt.remainingBalanceAfterMinor,
                    receipt.remainingBalanceCurrency || totalCurrency
                  )}
                </span>
              </div>
            )}

            <div className="py-2.5 flex items-center justify-between gap-3">
              <span className="text-[#172C46]/70 dark:text-slate-300 font-medium">التاريخ ووقت التنفيذ</span>
              <span className="font-mono-tabular text-xs font-semibold text-[#172C46] dark:text-slate-200" dir="ltr">
                {formatReceiptTimestampAr(receipt.executedAtIso)}
              </span>
            </div>

            <div className="py-2.5 flex items-center justify-between gap-3">
              <span className="text-[#172C46]/70 dark:text-slate-300 font-medium">حالة العملية</span>
              <span className="inline-flex items-center gap-1.5 font-bold text-emerald-700 dark:text-emerald-400">
                <Check className="w-4 h-4" />
                <span>{receipt.statusLabel || 'مكتملة بنجاح'}</span>
              </span>
            </div>
          </div>

          {actionNotice && (
            <div
              className={`p-3 rounded-xl text-xs font-semibold border ${
                actionNotice.ok
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
                  : 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
              }`}
            >
              {actionNotice.msg}
            </div>
          )}

          {/* Four Requested Action Buttons */}
          <div className="pt-2 grid grid-cols-2 sm:grid-cols-4 gap-2">
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={downloadingPdf}
              className="py-2.5 px-3 rounded-xl bg-[#172C46] hover:bg-[#1f3b5c] dark:bg-[#C6A66B] dark:hover:bg-[#b59457] text-white dark:text-[#0F1E32] text-xs font-bold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 shadow-sm whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>{downloadingPdf ? 'جاري التجهيز...' : 'تنزيل PDF'}</span>
            </button>

            <button
              type="button"
              onClick={handleSaveReceipt}
              disabled={savingReceipt || isSaved}
              className={`py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors border whitespace-nowrap ${
                isSaved
                  ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-700 dark:text-emerald-300 cursor-default'
                  : 'bg-[#C6A66B]/18 hover:bg-[#C6A66B]/30 border-[#C6A66B]/55 text-[#172C46] dark:text-[#DFC690]'
              } disabled:opacity-75`}
            >
              {isSaved ? <BookmarkCheck className="w-3.5 h-3.5 shrink-0" /> : <BookmarkPlus className="w-3.5 h-3.5 shrink-0" />}
              <span>{savingReceipt ? 'جاري الحفظ...' : isSaved ? 'تم الحفظ' : 'حفظ الإيصال'}</span>
            </button>

            <button
              type="button"
              onClick={handleShareReceipt}
              className="py-2.5 px-3 rounded-xl border border-[#C6A66B]/45 hover:bg-[#C6A66B]/12 text-[#172C46] dark:text-[#DFC690] text-xs font-bold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Share2 className="w-3.5 h-3.5 shrink-0" />
              <span>مشاركة الإيصال</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="py-2.5 px-3 rounded-xl border border-[#172C46]/20 dark:border-white/20 hover:bg-[#172C46]/5 dark:hover:bg-white/10 text-[#172C46] dark:text-slate-200 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <span>العودة للمحفظة</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
