import React, { useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { getAuthHeaders } from '../../lib/firebase';
import { parseApiJson } from '../../lib/httpClient';

interface LeaderSmsPaymentCardProps {
  canMutate: boolean;
  onNotice: (n: { ok: boolean; msg: string }) => void;
}

interface PaymentResult {
  payment_reference: string;
  status: string;
  amount: number;
  currency: string;
  next_action: string;
  remaining_otp_attempts?: number;
  provider_transaction_id?: string | null;
  outcome?: string;
}

export const LeaderSmsPaymentCard: React.FC<LeaderSmsPaymentCardProps> = ({
  canMutate,
  onNotice,
}) => {
  const [busy, setBusy] = useState(false);
  const [clientSummary, setClientSummary] = useState<string>('');
  const [mobile, setMobile] = useState('');
  const [amount, setAmount] = useState('10');
  const [description, setDescription] = useState('شحن وتحصيل تجريبي عبر LeaderSMS');
  const [activeRef, setActiveRef] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [paymentState, setPaymentState] = useState<PaymentResult | null>(null);

  const handleLoadClientInfo = async () => {
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/admin/external-providers/LEADERSMS/client-info', { headers });
      const json = await parseApiJson(res, 'تعذر جلب بيانات حساب LeaderSMS');
      if (!res.ok || !json?.ok) throw new Error(json?.error || 'فشل الاتصال');
      const c = json.client;
      const accts = Array.isArray(json.accounts)
        ? json.accounts.map((a: { username: string; preferred: boolean }) => `${a.username}${a.preferred ? ' (preferred)' : ''}`).join(' · ')
        : '';
      setClientSummary(
        `${c.client_name} (ID=${c.client_id}) · Auth=${c.auth_mode} · Enabled=${String(c.payment_api_enabled)} · Limit=${c.api_requests_per_minute}/min${accts ? ` · Accounts: ${accts}` : ''}`
      );
      onNotice({ ok: true, msg: 'تم جلب بيانات حساب LeaderSMS الحية بنجاح' });
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'خطأ في الاتصال' });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateOtpPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mobile.trim() || !Number(amount)) return;
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/v1/external-providers/LEADERSMS/payments', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mobile: mobile.trim(),
          amount: Number(amount),
          description: description.trim(),
        }),
      });
      const json = await parseApiJson(res, 'تعذر إنشاء طلب الدفع OTP');
      if (!res.ok || !json?.ok) throw new Error(json?.error || 'فشل إنشاء الطلب');
      setPaymentState(json.payment);
      setActiveRef(json.payment.payment_reference);
      onNotice({
        ok: true,
        msg: `تم إنشاء طلب الدفع (${json.payment.payment_reference}) — الحالة: ${json.payment.status}`,
      });
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل إنشاء الطلب' });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmOtp = async () => {
    if (!activeRef.trim() || !otpInput.trim()) return;
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/v1/external-providers/LEADERSMS/payments/${encodeURIComponent(activeRef.trim())}/confirm`,
        {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ otp: otpInput.trim() }),
        }
      );
      const json = await parseApiJson(res, 'تعذر تأكيد رمز OTP');
      if (!res.ok || !json?.ok) throw new Error(json?.error || 'رمز OTP غير صالح أو فشل التأكيد');
      setPaymentState(json.payment);
      setOtpInput('');
      onNotice({
        ok: true,
        msg: `نتيجة التأكيد: ${json.payment.status}${json.payment.provider_transaction_id ? ` · TX=${json.payment.provider_transaction_id}` : ''}`,
      });
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'فشل تأكيد OTP' });
    } finally {
      setBusy(false);
    }
  };

  const handleCheckStatus = async () => {
    if (!activeRef.trim()) return;
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/v1/external-providers/LEADERSMS/payments/${encodeURIComponent(activeRef.trim())}`,
        { headers }
      );
      const json = await parseApiJson(res, 'تعذر الاستعلام عن الحالة');
      if (!res.ok || !json?.ok) throw new Error(json?.error || 'فشل الاستعلام');
      setPaymentState(json.payment);
      onNotice({ ok: true, msg: `حالة العملية الحالية: ${json.payment.status}` });
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'خطأ في الاستعلام' });
    } finally {
      setBusy(false);
    }
  };

  const handleCancelPayment = async () => {
    if (!activeRef.trim()) return;
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/v1/external-providers/LEADERSMS/payments/${encodeURIComponent(activeRef.trim())}/cancel`,
        { method: 'POST', headers }
      );
      const json = await parseApiJson(res, 'تعذر إلغاء طلب الدفع');
      if (!res.ok || !json?.ok) throw new Error(json?.error || 'فشل الإلغاء');
      setPaymentState(json.payment);
      onNotice({ ok: true, msg: `تم إلغاء الطلب ${activeRef.trim()} (${json.payment.status})` });
    } catch (err) {
      onNotice({ ok: false, msg: err instanceof Error ? err.message : 'خطأ في الإلغاء' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white dark:bg-[#122238] border border-sky-500/35 rounded-2xl p-6 space-y-5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#172C46]/10 dark:border-white/10 pb-3">
        <div>
          <h3 className="text-sm font-extrabold text-[#172C46] dark:text-white flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-[#C6A66B]" />
            توثيق وتشغيل بوابة الدفع LeaderSMS (api.leadersms.ps · v1.0.0)
          </h3>
          <p className="text-[11px] text-[#172C46]/65 dark:text-slate-400 mt-0.5">
            توقيع HMAC-SHA256 تلقائي على الخادم (`X-Timestamp` + `X-Signature`) مع دعم BASIC وOAUTH2 والعملة `ILS` فقط.
          </p>
        </div>
        {canMutate && (
          <button
            type="button"
            onClick={() => void handleLoadClientInfo()}
            disabled={busy}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#172C46] text-white font-bold hover:bg-[#1f3b5c] disabled:opacity-50"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5 text-[#C6A66B]" />}
            قراءة بيانات الحساب (GET /v1/client)
          </button>
        )}
      </div>

      {/* Crucial Direction Warning */}
      <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-900 dark:text-amber-200 flex items-start gap-2.5 leading-relaxed">
        <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
        <div>
          <strong>تنبيه مالي مهم حول اتجاه العملية:</strong> حسب التوثيق الرسمي لـ{' '}
          <span className="font-mono">https://api.leadersms.ps/docs/swagger?openapi</span>، هذه البوابة مخصّصة{' '}
          <strong>لتحصيل دفعات من محفظة جوال بي عبر رمز OTP</strong> (إرسال OTP لرقم العميل ثم تأكيده لسحب المبلغ لحساب التاجر/المنصة)،{' '}
          <strong>ولا تتضمن نقطة صرف/شحن صادر (Payout)</strong> لتحويل الأموال من محفظة الركن إلى محفظة جوال بي مباشرةً.
        </div>
      </div>

      {clientSummary && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-800 dark:text-emerald-200 font-mono-tabular flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{clientSummary}</span>
        </div>
      )}

      {/* Official Endpoints Reference */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 font-mono text-[11px] bg-[#F8F7F3] dark:bg-[#0B1523] p-4 rounded-xl border border-[#172C46]/10 dark:border-white/10">
        <div><span className="text-emerald-700 dark:text-emerald-400 font-bold">GET</span> /v1/client — فحص الاعتماد والحدود</div>
        <div><span className="text-emerald-700 dark:text-emerald-400 font-bold">GET</span> /v1/payment-gateway-accounts — الحسابات</div>
        <div><span className="text-sky-700 dark:text-sky-400 font-bold">POST</span> /v1/payments — إنشاء دفعة وإرسال OTP</div>
        <div><span className="text-sky-700 dark:text-sky-400 font-bold">POST</span> /v1/payments/{'{ref}'}/confirm — تأكيد OTP</div>
        <div><span className="text-amber-700 dark:text-amber-400 font-bold">POST</span> /v1/payments/{'{ref}'}/cancel — إلغاء دفعة معلقة</div>
        <div><span className="text-emerald-700 dark:text-emerald-400 font-bold">GET</span> /v1/payments/{'{ref}'} — استعلام الحالة</div>
        <div className="md:col-span-2 pt-1 border-t border-[#172C46]/10 dark:border-white/10 text-[#172C46]/80 dark:text-slate-300">
          Webhook Route: <span className="font-bold">/api/v1/webhooks/providers/LEADERSMS</span> · Signing:{' '}
          <span className="font-bold">HMAC-SHA256(METHOD\nPATH\nTIMESTAMP\nSHA256(BODY))</span>
        </div>
      </div>

      {/* Live OTP Payment Lifecycle Console */}
      {canMutate && (
        <div className="space-y-4 pt-2">
          <div className="font-extrabold text-[#172C46] dark:text-white flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-[#C6A66B]" />
            تنفيذ دورة تحصيل OTP حقيقية (Create → Confirm / Cancel / Status)
          </div>

          <form onSubmit={handleCreateOtpPayment} className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
            <input
              value={mobile}
              onChange={(e) => setMobile(e.target.value)}
              placeholder="059XXXXXXX"
              className="md:col-span-3 px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
              dir="ltr"
              required
            />
            <input
              type="number"
              step="0.01"
              min="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="ILS"
              className="md:col-span-2 px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
              dir="ltr"
              required
            />
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="وصف العملية"
              className="md:col-span-4 px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523]"
            />
            <button
              type="submit"
              disabled={busy}
              className="md:col-span-3 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#C6A66B] text-[#172C46] font-extrabold hover:opacity-95 disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              إرسال OTP (POST /v1/payments)
            </button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
            <input
              value={activeRef}
              onChange={(e) => setActiveRef(e.target.value)}
              placeholder="payment_reference (PAY-...)"
              className="md:col-span-4 px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
              dir="ltr"
            />
            <input
              value={otpInput}
              onChange={(e) => setOtpInput(e.target.value)}
              placeholder="رمز OTP"
              className="md:col-span-2 px-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] font-mono-tabular"
              dir="ltr"
            />
            <button
              type="button"
              onClick={() => void handleConfirmOtp()}
              disabled={busy || !activeRef.trim() || !otpInput.trim()}
              className="md:col-span-2 px-3 py-2 rounded-xl bg-emerald-600 text-white font-bold disabled:opacity-45"
            >
              تأكيد OTP
            </button>
            <button
              type="button"
              onClick={() => void handleCheckStatus()}
              disabled={busy || !activeRef.trim()}
              className="md:col-span-2 px-3 py-2 rounded-xl bg-[#172C46] text-white font-bold disabled:opacity-45"
            >
              فحص الحالة
            </button>
            <button
              type="button"
              onClick={() => void handleCancelPayment()}
              disabled={busy || !activeRef.trim()}
              className="md:col-span-2 inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl border border-red-400 text-red-600 font-bold disabled:opacity-45"
            >
              <XCircle className="w-3.5 h-3.5" />
              إلغاء
            </button>
          </div>

          {paymentState && (
            <div className="p-3.5 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/15 dark:border-white/15 font-mono text-[11px] flex flex-wrap gap-x-5 gap-y-1">
              <span>REF: <strong>{paymentState.payment_reference}</strong></span>
              <span>STATUS: <strong>{paymentState.status}</strong></span>
              <span>AMOUNT: <strong>{paymentState.amount} {paymentState.currency}</strong></span>
              <span>NEXT: <strong>{paymentState.next_action}</strong></span>
              {paymentState.provider_transaction_id && (
                <span>PROVIDER_TX: <strong>{paymentState.provider_transaction_id}</strong></span>
              )}
              {typeof paymentState.remaining_otp_attempts === 'number' && (
                <span>OTP_LEFT: <strong>{paymentState.remaining_otp_attempts}</strong></span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
