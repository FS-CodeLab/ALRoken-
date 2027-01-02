import React, { useEffect, useState } from 'react';
import { CheckCircle2, Fingerprint, KeyRound, ScanFace, ShieldAlert, ShieldCheck, Trash2 } from 'lucide-react';
import {
  BiometricDeviceSummary,
  isWebAuthnPlatformSupported,
  listBiometricDevices,
  registerBiometricDevice,
  revokeBiometricDevice,
  verifyWithBiometricDevice,
} from '../lib/biometricService';

interface BiometricSecurityManagerProps {
  uid: string;
  displayName: string;
  onStatusChange?: (devicesCount: number) => void;
}

export const BiometricSecurityManager: React.FC<BiometricSecurityManagerProps> = ({
  uid,
  displayName,
  onStatusChange,
}) => {
  const [supported, setSupported] = useState<boolean | null>(null);
  const [devices, setDevices] = useState<BiometricDeviceSummary[]>([]);
  const [deviceLabel, setDeviceLabel] = useState('هاتفي الشخصي (FaceID / البصمة)');
  const [authType, setAuthType] = useState<'FINGERPRINT' | 'FACE_ID' | 'PLATFORM_PASSKEY'>('FINGERPRINT');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const refresh = async () => {
    try {
      const list = await listBiometricDevices();
      setDevices(list);
      onStatusChange?.(list.length);
    } catch {
      setDevices([]);
    }
  };

  useEffect(() => {
    void isWebAuthnPlatformSupported().then(setSupported);
    void refresh();
  }, [uid]);

  const handleEnroll = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const cred = await registerBiometricDevice({
        uid,
        displayName,
        deviceLabel,
        authenticatorType: authType,
      });
      setNotice({
        ok: true,
        text: `تم تفعيل المصادقة البيومترية على "${cred.deviceLabel}" بنجاح — يمكنك الآن استخدامها في الدخول وتأكيد التحويلات.`,
      });
      await refresh();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'تعذر تسجيل البصمة الرقمية',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleTestVerify = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await verifyWithBiometricDevice({
        purpose: 'TX_CONFIRM',
        txSummary: 'اختبار التحقق البيومتري الفوري',
      });
      setNotice({
        ok: res.verified,
        text: `تم التحقق التشفيري من البصمة بنجاح (${new Date(res.verifiedAtIso).toLocaleTimeString('ar-EG')}).`,
      });
      await refresh();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'فشل التحقق البيومتري',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (credentialId: string) => {
    setBusy(true);
    setNotice(null);
    try {
      await revokeBiometricDevice(uid, credentialId);
      setNotice({ ok: true, text: 'تم إلغاء ارتباط البصمة من هذا الجهاز.' });
      await refresh();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'تعذر حذف الجهاز',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-2xl border border-[#172C46]/15 dark:border-[#C6A66B]/25 bg-white dark:bg-[#0F1E32] p-5 space-y-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#172C46]/10 dark:bg-[#C6A66B]/15 text-[#172C46] dark:text-[#C6A66B] flex items-center justify-center">
            <Fingerprint className="w-6 h-6" />
          </div>
          <div>
            <h4 className="text-sm font-extrabold text-[#172C46] dark:text-white">
              المصادقة البيومترية (البصمة / FaceID – WebAuthn FIDO2)
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-300">
              تسجيل الدخول السريع وتوقيع التحويلات والمدفوعات الحساسة عبر مفتاح الأمان المحلي للجهاز مع رمز PIN كبديل مضمون.
            </p>
          </div>
        </div>
        <span
          className={`text-xs font-bold px-2.5 py-1 rounded-lg ${
            devices.length > 0
              ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
              : 'bg-amber-500/12 text-amber-700 dark:text-amber-300'
          }`}
        >
          {devices.length > 0 ? `مفعّل (${devices.length} جهاز)` : 'غير مفعّل بعد'}
        </span>
      </div>

      {supported === false && (
        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            بيئة المتصفح الحالية أو إطار العرض قد لا يدعم مستشعر البصمة الأصلي للجهاز — يظل رمز PIN المكون من 4 أرقام وكلمة المرور مفعّلين بالكامل كبديل آمن.
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <input
          value={deviceLabel}
          onChange={(e) => setDeviceLabel(e.target.value)}
          placeholder="اسم الجهاز (مثال: iPhone FaceID)"
          className="px-3.5 py-2.5 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-transparent text-xs"
        />
        <select
          value={authType}
          onChange={(e) => setAuthType(e.target.value as 'FINGERPRINT' | 'FACE_ID' | 'PLATFORM_PASSKEY')}
          className="px-3.5 py-2.5 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-white dark:bg-[#091321] text-xs"
        >
          <option value="FINGERPRINT">بصمة الإصبع (Fingerprint / TouchID)</option>
          <option value="FACE_ID">معرف الوجه (FaceID / Windows Hello)</option>
          <option value="PLATFORM_PASSKEY">مفتاح المرور الذكي (Platform Passkey)</option>
        </select>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleEnroll}
            disabled={busy}
            className="flex-1 py-2.5 px-3 rounded-xl bg-[#172C46] hover:bg-[#1f3b5c] dark:bg-[#C6A66B] dark:hover:bg-[#b59457] text-white dark:text-[#0F1E32] text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <ScanFace className="w-4 h-4" />
            <span>{busy ? 'جاري التفعيل...' : 'تفعيل البصمة'}</span>
          </button>
          {devices.length > 0 && (
            <button
              type="button"
              onClick={handleTestVerify}
              disabled={busy}
              className="py-2.5 px-3 rounded-xl border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 text-xs font-bold hover:bg-emerald-500/10"
            >
              اختبار البصمة
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div
          className={`p-3 rounded-xl text-xs font-semibold border ${
            notice.ok
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
          }`}
        >
          {notice.text}
        </div>
      )}

      {devices.length > 0 && (
        <div className="space-y-2 pt-2 border-t border-[#172C46]/10 dark:border-white/10">
          <div className="text-xs font-bold text-slate-500 dark:text-slate-300">الأجهزة البيومترية الموثقة</div>
          {devices.map((dev) => (
            <div
              key={dev.credentialId}
              className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#F8F7F3] dark:bg-white/5 border border-[#172C46]/10 dark:border-white/10"
            >
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <div>
                  <div className="text-xs font-bold">{dev.deviceLabel}</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                    {dev.authenticatorType} · أُنشئت {new Date(dev.createdAtIso).toLocaleDateString('ar-EG')}
                    {dev.lastUsedAtIso ? ` · آخر استخدام ${new Date(dev.lastUsedAtIso).toLocaleTimeString('ar-EG')}` : ''}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleRevoke(dev.credentialId)}
                disabled={busy}
                className="p-2 rounded-lg text-red-600 hover:bg-red-500/10"
                title="إلغاء البصمة"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

interface BiometricConfirmGateProps {
  hasEnrolledBiometric: boolean;
  biometricVerifiedToken: string | null;
  pinValue: string;
  onPinChange: (val: string) => void;
  onBiometricSuccess: (token: string) => void;
  txSummary: string;
}

export const BiometricConfirmGate: React.FC<BiometricConfirmGateProps> = ({
  hasEnrolledBiometric,
  biometricVerifiedToken,
  pinValue,
  onPinChange,
  onBiometricSuccess,
  txSummary,
}) => {
  const [verifying, setVerifying] = useState(false);
  const [err, setErr] = useState('');

  const triggerBio = async () => {
    setVerifying(true);
    setErr('');
    try {
      const res = await verifyWithBiometricDevice({
        purpose: 'TX_CONFIRM',
        txSummary,
      });
      if (res.verified) {
        onBiometricSuccess(res.biometricToken);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذر التحقق البيومتري — استخدم رمز PIN');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="rounded-xl border border-[#C6A66B]/35 bg-[#F8F7F3] dark:bg-white/5 p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-bold text-[#172C46] dark:text-[#DFC690]">
          <KeyRound className="w-4 h-4 text-[#C6A66B]" />
          <span>تأكيد التفويض الأمني للعملية</span>
        </div>
        {biometricVerifiedToken ? (
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>تم التوثيق البيومتري</span>
          </span>
        ) : hasEnrolledBiometric ? (
          <button
            type="button"
            onClick={triggerBio}
            disabled={verifying}
            className="px-3 py-1.5 rounded-lg bg-[#172C46] dark:bg-[#C6A66B] text-white dark:text-[#0F1E32] text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
          >
            <Fingerprint className="w-3.5 h-3.5" />
            <span>{verifying ? 'جاري التحقق...' : 'تأكيد بالبصمة / FaceID'}</span>
          </button>
        ) : null}
      </div>

      {err && <div className="text-[11px] text-red-600 dark:text-red-400">{err}</div>}

      <div className="flex items-center gap-2">
        <input
          type="password"
          inputMode="numeric"
          maxLength={6}
          value={pinValue}
          onChange={(e) => onPinChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
          placeholder="أدخل رمز PIN (4 أرقام)"
          className="flex-1 px-3 py-2 rounded-lg border border-[#172C46]/20 dark:border-white/15 bg-white dark:bg-[#091321] text-xs font-mono-tabular"
        />
        <span className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
          PIN مطلوب لتأكيد القيد
        </span>
      </div>
    </div>
  );
};
