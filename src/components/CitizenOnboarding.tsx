import React, { useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Lock,
  Phone,
  RefreshCw,
  Shield,
  UserCheck,
} from 'lucide-react';
import { getAuthHeaders } from '../lib/firebase';
import { parseApiJson } from '../lib/httpClient';
import { compressIdentityImage, isSafeDataImageUrl } from '../lib/imageUtils';
import { registerCitizenOnboarding } from '../lib/ruknService';

interface CitizenOnboardingProps {
  uid: string;
  email: string;
  displayNameSuggestion?: string;
  registrationEnabled: boolean;
  onCompleted: () => void;
}

export const CitizenOnboarding: React.FC<CitizenOnboardingProps> = ({
  uid,
  email,
  displayNameSuggestion = '',
  registrationEnabled,
  onCompleted,
}) => {
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Stage 1: Personal Info
  const nameParts = displayNameSuggestion.trim().split(/\s+/);
  const [firstName, setFirstName] = useState(nameParts[0] || '');
  const [fatherName, setFatherName] = useState('');
  const [grandfatherName, setGrandfatherName] = useState('');
  const [familyName, setFamilyName] = useState(nameParts[nameParts.length - 1] || '');
  const [nationalId, setNationalId] = useState('');
  const [birthDate, setBirthDate] = useState('1995-01-01');
  const [gender, setGender] = useState<'MALE' | 'FEMALE'>('MALE');
  const [city, setCity] = useState('رام الله');
  const [district, setDistrict] = useState('الوسط');
  const [address, setAddress] = useState('');

  // Stage 2: Phone & OTP
  const [countryCode, setCountryCode] = useState('+970');
  const [phoneRaw, setPhoneRaw] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [smsMessageId, setSmsMessageId] = useState('');
  const [smsSenderName, setSmsSenderName] = useState('');
  const [phoneVerified, setPhoneVerified] = useState(false);
  const [maskedPhone, setMaskedPhone] = useState('');

  // Stage 3: Credentials & Consents
  const [username, setUsername] = useState(email.split('@')[0]?.replace(/[^a-zA-Z0-9_]/g, '') || '');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [smsSubscriptionConsent, setSmsSubscriptionConsent] = useState(true);
  const [balanceInSmsConsent, setBalanceInSmsConsent] = useState(true);
  const [termsAccepted, setTermsAccepted] = useState(false);

  // Stage 4: KYC Docs (Real compressed images + metadata)
  const [idFrontDataUrl, setIdFrontDataUrl] = useState('');
  const [idFrontMeta, setIdFrontMeta] = useState('');
  const [idBackDataUrl, setIdBackDataUrl] = useState('');
  const [idBackMeta, setIdBackMeta] = useState('');
  const [selfieDataUrl, setSelfieDataUrl] = useState('');
  const [selfieMeta, setSelfieMeta] = useState('');
  const [compressingSlot, setCompressingSlot] = useState<'front' | 'back' | 'selfie' | null>(null);

  const idFrontUploaded = isSafeDataImageUrl(idFrontDataUrl);
  const idBackUploaded = isSafeDataImageUrl(idBackDataUrl);
  const selfieUploaded = isSafeDataImageUrl(selfieDataUrl);

  const handleImagePick = async (slot: 'front' | 'back' | 'selfie', file?: File) => {
    if (!file) return;
    setError('');
    setCompressingSlot(slot);
    try {
      const compressed = await compressIdentityImage(file);
      if (slot === 'front') {
        setIdFrontDataUrl(compressed.dataUrl);
        setIdFrontMeta(compressed.meta);
      } else if (slot === 'back') {
        setIdBackDataUrl(compressed.dataUrl);
        setIdBackMeta(compressed.meta);
      } else {
        setSelfieDataUrl(compressed.dataUrl);
        setSelfieMeta(compressed.meta);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر معالجة الصورة المرفوعة');
    } finally {
      setCompressingSlot(null);
    }
  };

  // Stage 5: Created identifiers
  const [createdNumbers, setCreatedNumbers] = useState<{ accountNumber: string; walletNumber: string } | null>(null);

  if (!registrationEnabled) {
    return (
      <div className="max-w-xl mx-auto my-12 bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-8 text-center">
        <Shield className="w-10 h-10 text-amber-600 mx-auto mb-3" />
        <h2 className="text-lg font-bold text-[#172C46] dark:text-white mb-2">
          التسجيل الجديد متوقف مؤقتاً من الإدارة
        </h2>
        <p className="text-sm text-[#172C46]/70 dark:text-slate-300">
          تم إيقاف استقبال طلبات إنشاء الحسابات الجديدة مركزياً. للاستفسار تواصل مع الدعم الرسمي عبر واتساب 0594344675.
        </p>
      </div>
    );
  }

  const handleSendOtp = async () => {
    setError('');
    setLoading(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/otp/challenge', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          phone: phoneRaw,
          countryCode,
          purpose: 'PHONE_VERIFICATION',
        }),
      });
      const data = await parseApiJson(res, 'فشل إرسال رمز OTP الرسمي عبر SMS');
      if (!res.ok) throw new Error(data.error || 'فشل إرسال رمز OTP الرسمي عبر SMS');
      setChallengeId(data.challengeId);
      setMaskedPhone(data.maskedPhone);
      setSmsMessageId(data.messageId || '');
      setSmsSenderName(data.senderName || 'TweetSMS');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إرسال الرمز');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async () => {
    setError('');
    setLoading(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/otp/verify', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          challengeId,
          code: otpInput,
          purpose: 'PHONE_VERIFICATION',
        }),
      });
      const data = await parseApiJson(res, 'رمز التحقق غير صحيح');
      if (!res.ok) throw new Error(data.error || 'رمز التحقق غير صحيح');
      setPhoneVerified(true);
      setStep(3);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل التحقق');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmitRegistration = async () => {
    setError('');
    if (!idFrontUploaded || !idBackUploaded || !selfieUploaded) {
      setError('يرجى إرفاق صورة الهوية من الأمام والخلف والصورة الشخصية لإتمام طلب التوثيق');
      return;
    }
    setLoading(true);
    try {
      const result = await registerCitizenOnboarding({
        uid,
        email,
        firstName,
        fatherName,
        grandfatherName,
        familyName,
        nationalId,
        birthDate,
        gender,
        city,
        district,
        address,
        phoneRaw,
        countryCode,
        phoneVerified,
        username,
        pin4Digits: pin,
        smsSubscriptionConsent,
        balanceInSmsConsent,
        idFrontUploaded,
        idBackUploaded,
        selfieUploaded,
        kycMedia: {
          idFrontDataUrl,
          idBackDataUrl,
          selfieDataUrl,
          idFrontMeta,
          idBackMeta,
          selfieMeta,
        },
      });
      setCreatedNumbers(result);
      setStep(5);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل إرسال طلب إنشاء الحساب');
    } finally {
      setLoading(false);
    }
  };

  const stepsMeta = [
    { id: 1, label: 'البيانات الشخصية' },
    { id: 2, label: 'تحقق الهاتف OTP' },
    { id: 3, label: 'الدخول والـ PIN' },
    { id: 4, label: 'توثيق الهوية KYC' },
    { id: 5, label: 'اكتمال الطلب' },
  ];

  return (
    <div className="max-w-3xl mx-auto py-8 px-4">
      <div className="bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-6 md:p-8 shadow-sm">
        <div className="flex items-center justify-between border-b border-[#172C46]/10 dark:border-white/10 pb-5 mb-6">
          <div>
            <h2 className="text-xl font-bold text-[#172C46] dark:text-white">
              فتح محفظة مواطن جديدة – RUKN WALLET
            </h2>
            <p className="text-xs text-[#172C46]/60 dark:text-slate-400 mt-1">
              الحساب الموثق بالبريد: {email}
            </p>
          </div>
          <span className="text-xs font-semibold text-[#C6A66B] tabular-nums">
            المرحلة {step} / 5
          </span>
        </div>

        {/* Step progress bar */}
        <div className="grid grid-cols-5 gap-2 mb-7">
          {stepsMeta.map((s) => (
            <div key={s.id} className="space-y-1.5">
              <div
                className={`h-1.5 rounded-full transition-colors ${
                  step >= s.id ? 'bg-[#C6A66B]' : 'bg-[#EEF1F5] dark:bg-white/10'
                }`}
              />
              <p
                className={`text-[11px] truncate ${
                  step === s.id
                    ? 'font-bold text-[#172C46] dark:text-white'
                    : 'text-[#172C46]/50 dark:text-slate-400'
                }`}
              >
                {s.id}. {s.label}
              </p>
            </div>
          ))}
        </div>

        {error && (
          <div className="mb-5 p-3.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-700 dark:text-red-300 text-sm">
            {error}
          </div>
        )}

        {/* STAGE 1 */}
        {step === 1 && (
          <div className="space-y-4 animate-rukn-enter">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                  الاسم الأول *
                </label>
                <input
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                  placeholder="مثال: أحمد"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                  اسم الأب *
                </label>
                <input
                  value={fatherName}
                  onChange={(e) => setFatherName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                  placeholder="مثال: محمد"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                  اسم الجد
                </label>
                <input
                  value={grandfatherName}
                  onChange={(e) => setGrandfatherName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                  placeholder="مثال: محمود"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                  اسم العائلة *
                </label>
                <input
                  value={familyName}
                  onChange={(e) => setFamilyName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                  placeholder="مثال: الخطيب"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                  رقم الهوية الوطنية *
                </label>
                <input
                  value={nationalId}
                  onChange={(e) => setNationalId(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                  placeholder="9 أرقام"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                  تاريخ الميلاد *
                </label>
                <input
                  type="date"
                  value={birthDate}
                  onChange={(e) => setBirthDate(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                  الجنس *
                </label>
                <select
                  value={gender}
                  onChange={(e) => setGender(e.target.value as 'MALE' | 'FEMALE')}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                >
                  <option value="MALE">ذكر</option>
                  <option value="FEMALE">أنثى</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                  المدينة *
                </label>
                <input
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                  المنطقة
                </label>
                <input
                  value={district}
                  onChange={(e) => setDistrict(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                  العنوان التفصيلي
                </label>
                <input
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                  placeholder="الشارع / البناية"
                />
              </div>
            </div>

            <div className="flex justify-end pt-4">
              <button
                onClick={() => {
                  if (!firstName.trim() || !fatherName.trim() || !familyName.trim() || nationalId.trim().length < 5) {
                    setError('يرجى تعبئة الاسم الرباعي ورقم الهوية الوطنية بشكل صحيح');
                    return;
                  }
                  setError('');
                  setStep(2);
                }}
                className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-[#172C46] text-white text-sm font-semibold hover:bg-[#1f3b5c] transition-colors"
              >
                التالي: بيانات الهاتف
                <ChevronLeft className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* STAGE 2 */}
        {step === 2 && (
          <div className="space-y-5 animate-rukn-enter">
            <div className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#172C46] dark:text-white mb-2">
                <Phone className="w-4 h-4 text-[#C6A66B]" />
                التحقق من رقم الجوال عبر SMS OTP (تطبيع E.164)
              </div>
              <p className="text-xs text-[#172C46]/65 dark:text-slate-400">
                يتم إرسال رمز تحقق من 6 أرقام صالح لمدة 5 دقائق وبحد أقصى 5 محاولات.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1.5">رمز الدولة</label>
                <select
                  value={countryCode}
                  onChange={(e) => setCountryCode(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                >
                  <option value="+970">+970 (فلسطين)</option>
                  <option value="+972">+972</option>
                  <option value="+962">+962 (الأردن)</option>
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold mb-1.5">رقم الجوال *</label>
                <div className="flex gap-2">
                  <input
                    value={phoneRaw}
                    onChange={(e) => setPhoneRaw(e.target.value)}
                    className="flex-1 px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                    placeholder="059XXXXXXX"
                    dir="ltr"
                  />
                  <button
                    onClick={handleSendOtp}
                    disabled={loading || !phoneRaw.trim()}
                    className="px-4 py-2.5 rounded-xl bg-[#C6A66B] text-[#172C46] text-sm font-bold hover:bg-[#b59457] disabled:opacity-50 whitespace-nowrap"
                  >
                    {loading ? 'جاري الإرسال...' : challengeId ? 'إعادة إرسال OTP' : 'إرسال رمز OTP'}
                  </button>
                </div>
              </div>
            </div>

            {challengeId && (
              <div className="p-4 rounded-xl border border-[#C6A66B]/40 bg-[#C6A66B]/5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-[#172C46] dark:text-slate-200">
                    تم إرسال رسالة رسمية إلى: <strong className="font-mono-tabular">{maskedPhone}</strong>
                  </span>
                  {smsMessageId && (
                    <span className="text-emerald-700 dark:text-emerald-300 font-mono-tabular">
                      {smsSenderName || 'TweetSMS'} · مرجع #{smsMessageId}
                    </span>
                  )}
                </div>
                <div className="flex gap-2">
                  <input
                    value={otpInput}
                    onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    className="flex-1 px-4 py-2.5 rounded-xl border border-[#172C46]/20 dark:border-white/20 bg-white dark:bg-[#0B1523] text-center text-lg tracking-[0.4em] font-mono-tabular"
                    placeholder="••••••"
                    dir="ltr"
                  />
                  <button
                    onClick={handleVerifyOtp}
                    disabled={loading || otpInput.length !== 6}
                    className="px-5 py-2.5 rounded-xl bg-[#172C46] text-white text-sm font-semibold hover:bg-[#1f3b5c] disabled:opacity-50 whitespace-nowrap"
                  >
                    تأكيد الرمز
                  </button>
                </div>
              </div>
            )}

            <div className="flex justify-between pt-4">
              <button
                onClick={() => setStep(1)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 text-sm font-medium"
              >
                <ChevronRight className="w-4 h-4" />
                السابق
              </button>
            </div>
          </div>
        )}

        {/* STAGE 3 */}
        {step === 3 && (
          <div className="space-y-4 animate-rukn-enter">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold mb-1.5">اسم المستخدم (Username) *</label>
                <input
                  value={username}
                  onChange={(e) => setUsername(e.target.value.replace(/[^a-zA-Z0-9_.-]/g, ''))}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                  dir="ltr"
                  placeholder="ahmad_khatib"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">
                  <Lock className="w-3.5 h-3.5 inline ml-1 text-[#C6A66B]" />
                  رمز الدخول السريع PIN (4 أرقام) *
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular tracking-widest"
                  dir="ltr"
                  placeholder="••••"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">تأكيد رمز PIN *</label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular tracking-widest"
                  dir="ltr"
                  placeholder="••••"
                />
              </div>
            </div>

            <div className="space-y-2.5 pt-2 border-t border-[#172C46]/10 dark:border-white/10">
              <label className="flex items-start gap-3 text-xs leading-relaxed cursor-pointer">
                <input
                  type="checkbox"
                  checked={smsSubscriptionConsent}
                  onChange={(e) => setSmsSubscriptionConsent(e.target.checked)}
                  className="mt-1 rounded border-[#172C46]/30"
                />
                <span>
                  أوافق على الاشتراك الشهري لخدمة إشعارات SMS بقيمة <strong>5.00 ₪ شهرياً</strong> وفق سياسة الخصم من الرصيد المتاح المسموح دون رصيد سالب.
                </span>
              </label>

              <label className="flex items-start gap-3 text-xs leading-relaxed cursor-pointer">
                <input
                  type="checkbox"
                  checked={balanceInSmsConsent}
                  onChange={(e) => setBalanceInSmsConsent(e.target.checked)}
                  className="mt-1 rounded border-[#172C46]/30"
                />
                <span>
                  أوافق على إظهار الرصيد المتبقي ضمن رسائل SMS لتأكيد التحويلات المالية (اختياري).
                </span>
              </label>

              <label className="flex items-start gap-3 text-xs leading-relaxed cursor-pointer">
                <input
                  type="checkbox"
                  checked={termsAccepted}
                  onChange={(e) => setTermsAccepted(e.target.checked)}
                  className="mt-1 rounded border-[#172C46]/30"
                />
                <span>
                  أوافق على الشروط والأحكام وسياسة الخصوصية وإجراءات الامتثال الخاصة بمنظومة RUKN WALLET 2026. *
                </span>
              </label>
            </div>

            <div className="flex justify-between pt-4">
              <button
                onClick={() => setStep(2)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 text-sm font-medium"
              >
                <ChevronRight className="w-4 h-4" />
                السابق
              </button>
              <button
                onClick={() => {
                  if (username.trim().length < 3) {
                    setError('اسم المستخدم يجب أن لا يقل عن 3 أحرف');
                    return;
                  }
                  if (!/^\d{4}$/.test(pin) || pin !== confirmPin) {
                    setError('يجب إدخال رمز PIN من 4 أرقام وتأكيده بشكل متطابق');
                    return;
                  }
                  if (!termsAccepted) {
                    setError('يرجى الموافقة على الشروط والأحكام وسياسة الخصوصية');
                    return;
                  }
                  setError('');
                  setStep(4);
                }}
                className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-[#172C46] text-white text-sm font-semibold hover:bg-[#1f3b5c]"
              >
                التالي: توثيق الهوية
                <ChevronLeft className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* STAGE 4 */}
        {step === 4 && (
          <div className="space-y-5 animate-rukn-enter">
            <div className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#C6A66B]/30 text-xs text-[#172C46]/80 dark:text-slate-300 leading-relaxed">
              تُحفظ صور الهوية والصورة الشخصية ضمن خزنة توثيق معزولة ومضغوطة تلقائياً لعرضها على موظف الامتثال (KYC) أثناء المطابقة البصرية المباشرة.
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {(
                [
                  {
                    slot: 'front' as const,
                    title: 'صورة الهوية (الأمام)',
                    subtitle: 'الوجه الأمامي بوضوح كامل',
                    dataUrl: idFrontDataUrl,
                    meta: idFrontMeta,
                    done: idFrontUploaded,
                  },
                  {
                    slot: 'back' as const,
                    title: 'صورة الهوية (الخلف)',
                    subtitle: 'الوجه الخلفي والباركود',
                    dataUrl: idBackDataUrl,
                    meta: idBackMeta,
                    done: idBackUploaded,
                  },
                  {
                    slot: 'selfie' as const,
                    title: 'صورة شخصية للمطابقة',
                    subtitle: 'صورة واضحة للوجه (Selfie)',
                    dataUrl: selfieDataUrl,
                    meta: selfieMeta,
                    done: selfieUploaded,
                  },
                ] as const
              ).map((docItem) => (
                <label
                  key={docItem.slot}
                  className={`cursor-pointer border rounded-2xl p-4 text-center transition-colors flex flex-col justify-between gap-3 ${
                    docItem.done
                      ? 'border-emerald-600/40 bg-emerald-500/5'
                      : 'border-dashed border-[#172C46]/25 dark:border-white/20 hover:border-[#C6A66B] bg-[#F8F7F3]/50 dark:bg-[#0B1523]/50'
                  }`}
                >
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    capture={docItem.slot === 'selfie' ? 'user' : 'environment'}
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleImagePick(docItem.slot, f);
                      e.target.value = '';
                    }}
                  />
                  {docItem.done ? (
                    <div className="space-y-2.5">
                      <div className="relative h-36 rounded-xl overflow-hidden border border-[#172C46]/15 dark:border-white/15 bg-black/5">
                        <img
                          src={docItem.dataUrl}
                          alt={docItem.title}
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="flex items-center justify-center gap-1.5 text-emerald-700 dark:text-emerald-300 text-xs font-bold">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>{docItem.title}</span>
                      </div>
                      <div className="text-[11px] font-mono-tabular text-[#172C46]/60 dark:text-slate-400">
                        {docItem.meta}
                      </div>
                      <div className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#C6A66B]">
                        <RefreshCw className="w-3 h-3" />
                        استبدال الصورة
                      </div>
                    </div>
                  ) : (
                    <div className="py-5 space-y-2">
                      <Camera className="w-8 h-8 text-[#C6A66B] mx-auto" />
                      <div className="text-sm font-semibold text-[#172C46] dark:text-white">
                        {docItem.title}
                      </div>
                      <div className="text-xs text-[#172C46]/60 dark:text-slate-400">
                        {compressingSlot === docItem.slot ? 'جاري الضغط والمعالجة...' : docItem.subtitle}
                      </div>
                    </div>
                  )}
                </label>
              ))}
            </div>

            <div className="flex justify-between pt-4">
              <button
                onClick={() => setStep(3)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 text-sm font-medium"
              >
                <ChevronRight className="w-4 h-4" />
                السابق
              </button>
              <button
                onClick={handleSubmitRegistration}
                disabled={loading}
                className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-[#C6A66B] text-[#172C46] text-sm font-bold hover:bg-[#b59457] disabled:opacity-50"
              >
                <UserCheck className="w-4 h-4" />
                {loading ? 'جاري إرسال الطلب...' : 'إرسال طلب التوثيق للإدارة'}
              </button>
            </div>
          </div>
        )}

        {/* STAGE 5 */}
        {step === 5 && (
          <div className="text-center py-6 space-y-5 animate-rukn-enter">
            <div className="w-16 h-16 mx-auto rounded-2xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center">
              <CheckCircle2 className="w-9 h-9" />
            </div>
            <h3 className="text-xl font-bold text-[#172C46] dark:text-white">
              تم استلام طلب إنشاء حسابك بنجاح، وسيتم مراجعة بياناتك من الإدارة وإشعارك عند اكتمال التوثيق.
            </h3>
            {createdNumbers && (
              <div className="max-w-md mx-auto p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 text-sm space-y-1.5 font-mono-tabular">
                <div className="flex justify-between">
                  <span className="text-[#172C46]/65 dark:text-slate-400">رقم الحساب:</span>
                  <span className="font-bold text-[#172C46] dark:text-white">{createdNumbers.accountNumber}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#172C46]/65 dark:text-slate-400">رقم المحفظة:</span>
                  <span className="font-bold text-[#172C46] dark:text-white">{createdNumbers.walletNumber}</span>
                </div>
              </div>
            )}
            <p className="text-xs text-[#172C46]/65 dark:text-slate-400 max-w-md mx-auto">
              ملاحظة امتثال: لا يسمح بالتحويل أو استقبال الأموال قبل اعتماد التوثيق وتفعيل الحساب من موظف KYC.
            </p>
            <button
              onClick={onCompleted}
              className="px-7 py-2.5 rounded-xl bg-[#172C46] text-white text-sm font-semibold hover:bg-[#1f3b5c]"
            >
              الانتقال إلى لوحة المحفظة
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
