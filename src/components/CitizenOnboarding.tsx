import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Briefcase,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Globe,
  Info,
  Lock,
  Phone,
  RefreshCw,
  Shield,
  Smartphone,
  UserCheck,
} from 'lucide-react';
import { getAuthHeaders } from '../lib/firebase';
import { parseApiJson } from '../lib/httpClient';
import { compressIdentityImage, isSafeDataImageUrl } from '../lib/imageUtils';
import {
  TelecomOperator,
  SupportedCountryCode,
  assembleFullNameEn,
  detectCountryFromPhone,
  detectTelecomOperatorFromPhone,
  validateEnglishNamePart,
  validateNationalIdByCountry,
  validatePhoneByCountry,
} from '../lib/onboardingValidation';
import { normalizePhoneE164, sha256Hex } from '../lib/ledgerEngine';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { registerCitizenOnboarding } from '../lib/ruknService';

interface CitizenOnboardingProps {
  uid: string;
  email: string;
  displayNameSuggestion?: string;
  registrationEnabled: boolean;
  lang?: 'ar' | 'en';
  onCompleted: () => void;
}

export const CitizenOnboarding: React.FC<CitizenOnboardingProps> = ({
  uid,
  email,
  displayNameSuggestion = '',
  registrationEnabled,
  lang: initialLang = 'ar',
  onCompleted,
}) => {
  const [uiLang, setUiLang] = useState<'ar' | 'en'>(initialLang);
  useEffect(() => {
    setUiLang(initialLang);
  }, [initialLang]);
  const isAr = uiLang === 'ar';

  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Stage 1: Personal Info (Arabic + Mandatory 4-Part English Name + Demographics & Employment)
  const nameParts = displayNameSuggestion.trim().split(/\s+/);
  const [firstName, setFirstName] = useState(nameParts[0] || '');
  const [fatherName, setFatherName] = useState('');
  const [grandfatherName, setGrandfatherName] = useState('');
  const [familyName, setFamilyName] = useState(nameParts.length > 1 ? nameParts[nameParts.length - 1] : '');

  const [firstNameEn, setFirstNameEn] = useState('');
  const [fatherNameEn, setFatherNameEn] = useState('');
  const [grandfatherNameEn, setGrandfatherNameEn] = useState('');
  const [familyNameEn, setFamilyNameEn] = useState('');

  const [nationalId, setNationalId] = useState('');
  const [birthDate, setBirthDate] = useState('1995-01-01');
  const [gender, setGender] = useState<'MALE' | 'FEMALE'>('MALE');
  const [nationality, setNationality] = useState('فلسطيني / Palestinian');
  const [placeOfBirth, setPlaceOfBirth] = useState('رام الله');
  const [maritalStatus, setMaritalStatus] = useState<'SINGLE' | 'MARRIED' | 'DIVORCED' | 'WIDOWED'>('SINGLE');
  const [city, setCity] = useState('رام الله');
  const [district, setDistrict] = useState('الوسط');
  const [address, setAddress] = useState('');
  const [employmentStatus, setEmploymentStatus] = useState<
    'EMPLOYED' | 'SELF_EMPLOYED' | 'BUSINESS_OWNER' | 'STUDENT' | 'UNEMPLOYED' | 'RETIRED'
  >('EMPLOYED');
  const [occupation, setOccupation] = useState('');
  const [employerName, setEmployerName] = useState('');
  const [sourceOfIncome, setSourceOfIncome] = useState('راتب شهري');

  // Stage 2: Phone & OTP + Telecom Operator (Palestine +970/+972 & Egypt +20)
  const [country, setCountry] = useState<SupportedCountryCode>('PS');
  const [countryCode, setCountryCode] = useState('+970');
  const [phoneRaw, setPhoneRaw] = useState('');
  const [telecomOperator, setTelecomOperator] = useState<TelecomOperator>('JAWWAL');
  const [telecomManuallySelected, setTelecomManuallySelected] = useState(false);
  const [challengeId, setChallengeId] = useState('');
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const otpInput = otpDigits.join('');
  const otpRefs = React.useRef<Array<HTMLInputElement | null>>([]);
  const [resendCooldownSec, setResendCooldownSec] = useState(0);
  const [otpAttemptsLeft, setOtpAttemptsLeft] = useState(5);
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

  const fullNameEnPreview = useMemo(
    () =>
      assembleFullNameEn({
        firstNameEn,
        fatherNameEn,
        grandfatherNameEn,
        familyNameEn,
      }),
    [firstNameEn, fatherNameEn, grandfatherNameEn, familyNameEn]
  );

  const englishPartChecks = useMemo(
    () => ({
      first: validateEnglishNamePart(firstNameEn, true),
      father: validateEnglishNamePart(fatherNameEn, true),
      grandfather: validateEnglishNamePart(grandfatherNameEn, true),
      family: validateEnglishNamePart(familyNameEn, true),
    }),
    [firstNameEn, fatherNameEn, grandfatherNameEn, familyNameEn]
  );

  useEffect(() => {
    if (resendCooldownSec <= 0) return;
    const t = setTimeout(() => setResendCooldownSec((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [resendCooldownSec]);

  const handleCountrySelect = (nextCountry: SupportedCountryCode) => {
    setCountry(nextCountry);
    setTelecomManuallySelected(false);
    if (nextCountry === 'EG') {
      setCountryCode('+20');
      setTelecomOperator('VODAFONE_EG');
      if (nationality.includes('فلسطيني')) setNationality('مصري / Egyptian');
      if (city === 'رام الله') setCity('القاهرة');
      if (placeOfBirth === 'رام الله') setPlaceOfBirth('القاهرة');
    } else {
      setCountryCode('+970');
      setTelecomOperator('JAWWAL');
      if (nationality.includes('مصري')) setNationality('فلسطيني / Palestinian');
      if (city === 'القاهرة') setCity('رام الله');
      if (placeOfBirth === 'القاهرة') setPlaceOfBirth('رام الله');
    }
  };

  const handlePhoneChange = (val: string) => {
    setPhoneRaw(val);
    const detectedCountry = detectCountryFromPhone(val);
    if (val.trim().startsWith('+20') || (!val.trim().startsWith('+') && /^0?1[0125]/.test(val.replace(/\D/g, '')))) {
      if (country !== 'EG') {
        setCountry('EG');
        setCountryCode('+20');
      }
    } else if (detectedCountry === 'PS' && val.trim().startsWith('+972')) {
      setCountry('PS');
      setCountryCode('+972');
    }
    if (!telecomManuallySelected) {
      const detected = detectTelecomOperatorFromPhone(val);
      if (detected !== 'OTHER') {
        setTelecomOperator(detected);
      }
    }
  };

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
      setError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'تعذر معالجة الصورة المرفوعة'
            : 'Unable to process uploaded image'
      );
    } finally {
      setCompressingSlot(null);
    }
  };

  // Stage 5: Created identifiers
  const [createdNumbers, setCreatedNumbers] = useState<{ accountNumber: string; walletNumber: string } | null>(null);

  if (!registrationEnabled) {
    return (
      <div
        dir={isAr ? 'rtl' : 'ltr'}
        className="max-w-xl mx-auto my-12 bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-8 text-center"
      >
        <Shield className="w-10 h-10 text-amber-600 mx-auto mb-3" />
        <h2 className="text-lg font-bold text-[#172C46] dark:text-white mb-2">
          {isAr
            ? 'التسجيل الجديد متوقف مؤقتاً من الإدارة'
            : 'New Registrations Are Temporarily Paused by Administration'}
        </h2>
        <p className="text-sm text-[#172C46]/70 dark:text-slate-300">
          {isAr
            ? 'تم إيقاف استقبال طلبات إنشاء الحسابات الجديدة مركزياً. للاستفسار تواصل مع الدعم الرسمي عبر واتساب 0594344675.'
            : 'New wallet registration requests are centrally paused. Contact official support on WhatsApp 0594344675.'}
        </p>
      </div>
    );
  }

  const handleSendOtp = async () => {
    setError('');
    const check = validatePhoneByCountry(phoneRaw, countryCode as '+970' | '+972' | '+20');
    if (!check.valid) {
      setError(check.errorAr || (isAr ? 'رقم الجوال غير صالح' : 'Invalid mobile number'));
      return;
    }
    setLoading(true);
    try {
      // Duplicate mobile number prevention check in directory
      const normalizedE164 = normalizePhoneE164(phoneRaw, countryCode);
      const phoneHash = await sha256Hex(normalizedE164);
      const dupSnap = await getDocs(
        query(collection(db, 'directory'), where('phoneHash', '==', phoneHash), limit(1))
      ).catch(() => null);
      if (dupSnap && !dupSnap.empty && dupSnap.docs[0].data()?.uid !== uid) {
        throw new Error(
          isAr
            ? 'رقم الجوال المدخل مسجل بالفعل لحساب محفظة آخر. يرجى استخدام رقمك الشخصي أو تسجيل الدخول بحسابك السابق.'
            : 'This mobile number is already registered to another wallet account.'
        );
      }

      const headers = await getAuthHeaders();
      const res = await fetch('/api/otp/challenge', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          phone: check.e164,
          countryCode,
          purpose: 'PHONE_VERIFICATION',
        }),
      });
      const data = await parseApiJson(
        res,
        isAr ? 'فشل إرسال رمز OTP الرسمي عبر SMS' : 'Failed to send SMS OTP code'
      );
      if (!res.ok) {
        throw new Error(data.error || (isAr ? 'فشل إرسال رمز OTP الرسمي عبر SMS' : 'Failed to send SMS OTP code'));
      }
      setChallengeId(data.challengeId);
      setMaskedPhone(data.maskedPhone);
      setSmsMessageId(data.messageId || '');
      setSmsSenderName(data.senderName || 'TweetSMS');
      setOtpDigits(['', '', '', '', '', '']);
      setOtpAttemptsLeft(5);
      setResendCooldownSec(60);
    } catch (err) {
      setError(err instanceof Error ? err.message : isAr ? 'تعذر إرسال الرمز' : 'Unable to send OTP');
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
      const data = await parseApiJson(res, isAr ? 'رمز التحقق غير صحيح' : 'Invalid OTP verification code');
      if (!res.ok) {
        setOtpAttemptsLeft((n) => Math.max(0, n - 1));
        throw new Error(data.error || (isAr ? 'رمز التحقق غير صحيح' : 'Invalid OTP verification code'));
      }
      setPhoneVerified(true);
      setStep(3);
    } catch (err) {
      setError(err instanceof Error ? err.message : isAr ? 'فشل التحقق' : 'Verification failed');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmitRegistration = async () => {
    setError('');
    if (!idFrontUploaded || !idBackUploaded || !selfieUploaded) {
      setError(
        isAr
          ? 'يرجى إرفاق صورة الهوية من الأمام والخلف والصورة الشخصية لإتمام طلب التوثيق'
          : 'Please upload ID front, ID back, and selfie photo to submit KYC verification'
      );
      return;
    }
    setLoading(true);
    try {
      const result = await registerCitizenOnboarding({
        uid,
        email,
        firstName: firstName.trim(),
        fatherName: fatherName.trim(),
        grandfatherName: grandfatherName.trim(),
        familyName: familyName.trim(),
        firstNameEn: englishPartChecks.first.normalized,
        fatherNameEn: englishPartChecks.father.normalized,
        grandfatherNameEn: englishPartChecks.grandfather.normalized,
        familyNameEn: englishPartChecks.family.normalized,
        nationalId: nationalId.trim(),
        birthDate,
        gender,
        nationality: nationality.trim(),
        placeOfBirth: placeOfBirth.trim(),
        maritalStatus,
        city: city.trim(),
        district: district.trim(),
        address: address.trim(),
        phoneRaw: phoneRaw.trim(),
        countryCode,
        phoneVerified,
        country,
        telecomOperator,
        employmentStatus,
        occupation: occupation.trim(),
        employerName: employerName.trim(),
        sourceOfIncome: sourceOfIncome.trim(),
        preferredLang: uiLang,
        username: username.trim(),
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
      setError(
        err instanceof Error ? err.message : isAr ? 'فشل إرسال طلب إنشاء الحساب' : 'Failed to submit registration'
      );
    } finally {
      setLoading(false);
    }
  };

  const validateStage1AndProceed = () => {
    if (!firstName.trim() || !fatherName.trim() || !grandfatherName.trim() || !familyName.trim()) {
      setError(
        isAr
          ? 'يرجى تعبئة الاسم الرباعي الكامل باللغة العربية (الأول، الأب، الجد، العائلة).'
          : 'Please complete all four Arabic name parts (First, Father, Grandfather, Family).'
      );
      return;
    }

    const enChecks = [
      { labelAr: 'الاسم الأول بالإنجليزية', labelEn: 'First Name (EN)', check: englishPartChecks.first },
      { labelAr: 'اسم الأب بالإنجليزية', labelEn: "Father's Name (EN)", check: englishPartChecks.father },
      { labelAr: 'اسم الجد بالإنجليزية', labelEn: "Grandfather's Name (EN)", check: englishPartChecks.grandfather },
      { labelAr: 'اسم العائلة بالإنجليزية', labelEn: 'Family Name (EN)', check: englishPartChecks.family },
    ];

    for (const item of enChecks) {
      if (!item.check.valid) {
        if (item.check.reason === 'ARABIC_NOT_ALLOWED') {
          setError(
            isAr
              ? `حقل "${item.labelAr}" يجب أن يُكتب بالأحرف الإنجليزية اللاتينية فقط ولا يقبل الأحرف العربية.`
              : `${item.labelEn} must use English Latin letters only (Arabic characters are not permitted).`
          );
          return;
        }
        if (item.check.reason === 'INVALID_CHARS') {
          setError(
            isAr
              ? `حقل "${item.labelAr}" يحتوي على رموز غير مسموحة؛ يُسمح بالأحرف الإنجليزية فقط.`
              : `${item.labelEn} contains invalid characters; English letters only.`
          );
          return;
        }
        setError(
          isAr
            ? `يرجى إدخال "${item.labelAr}" لإكمال الاسم الرباعي بالإنجليزية.`
            : `Please enter ${item.labelEn} to complete the four-part English name.`
        );
        return;
      }
    }

    const idCheck = validateNationalIdByCountry(nationalId, country);
    if (nationalId.trim().length < 5 || (!idCheck.valid && country === 'PS' && nationalId.trim().length < 9) || !city.trim()) {
      setError(
        idCheck.errorAr ||
          (isAr
            ? 'يرجى إدخال رقم الهوية الوطنية الصحيح والمدينة.'
            : 'Please enter a valid National ID and city.')
      );
      return;
    }

    setError('');
    setStep(2);
  };

  const stepsMeta = [
    { id: 1, label: isAr ? 'البيانات والاسم الرباعي' : 'Personal & 4-Part EN Name' },
    { id: 2, label: isAr ? 'الهاتف والشبكة OTP' : 'Phone, Telecom & OTP' },
    { id: 3, label: isAr ? 'الدخول والـ PIN' : 'Credentials & PIN' },
    { id: 4, label: isAr ? 'توثيق الهوية KYC' : 'KYC Documents' },
    { id: 5, label: isAr ? 'اكتمال الطلب' : 'Submitted' },
  ];

  const renderEnFieldStatus = (val: string, check: ReturnType<typeof validateEnglishNamePart>) => {
    if (!val.trim()) return null;
    if (check.valid) {
      return (
        <p className="text-[11px] text-emerald-700 dark:text-emerald-300 mt-1 flex items-center gap-1">
          <CheckCircle2 className="w-3 h-3 shrink-0" />
          {isAr ? 'مقبول بالإنجليزية' : 'Valid English input'}
        </p>
      );
    }
    return (
      <p className="text-[11px] text-red-600 dark:text-red-400 mt-1 flex items-center gap-1">
        <AlertTriangle className="w-3 h-3 shrink-0" />
        {check.reason === 'ARABIC_NOT_ALLOWED'
          ? isAr
            ? 'ممنوع استخدام الأحرف العربية — إنجليزي فقط'
            : 'Arabic letters not allowed — English only'
          : isAr
            ? 'أحرف إنجليزية فقط (A-Z)'
            : 'English letters only (A-Z)'}
      </p>
    );
  };

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="max-w-4xl mx-auto py-8 px-4 space-y-5">
      {/* Independent Platform Legal Disclosure */}
      <div className="rounded-2xl border border-[#C6A66B]/35 bg-[#C6A66B]/10 dark:bg-[#C6A66B]/10 px-5 py-4 flex items-start gap-3">
        <Info className="w-5 h-5 text-[#C6A66B] shrink-0 mt-0.5" />
        <div className="text-xs leading-relaxed text-[#172C46] dark:text-slate-200 space-y-1">
          <div className="font-bold">
            {isAr
              ? 'إفصاح قانوني وتشغيلي: منظومة إدارة وتجهيز طلبات محافظ مستقل'
              : 'Independent Platform Disclosure'}
          </div>
          <p className="text-[#0F2942]/80 dark:text-slate-300">
            {isAr
              ? 'منصة NABD CASH – نبض كاش هي منظومة مالية رقمية مستقلة لتجهيز بيانات التسجيل وإدارة طلبات الحسابات والتحقق الأولي من الهوية KYC. يتم الاعتماد النهائي عبر مراجعة الامتثال الداخلي.'
              : 'NABD CASH is an independent digital wallet & digital services platform. Final account activation takes place after internal KYC compliance verification.'}
          </p>
        </div>
      </div>

      <div className="bg-white dark:bg-[#0F2942] border border-[#E5E7EB] dark:border-sky-400/20 rounded-2xl p-6 md:p-8 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] dark:border-white/10 pb-5 mb-6">
          <div>
            <h2 className="text-xl font-bold text-[#0F2942] dark:text-white">
              {isAr
                ? 'فتح محفظة مواطن جديدة – نبض كاش'
                : 'Citizen Wallet Registration — NABD CASH'}
            </h2>
            <p className="text-xs text-[#172C46]/60 dark:text-slate-400 mt-1">
              {isAr ? `الحساب الموثق بالبريد: ${email}` : `Verified Email: ${email}`}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setUiLang((prev) => (prev === 'ar' ? 'en' : 'ar'))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs font-bold text-[#172C46] dark:text-slate-200 hover:border-[#C6A66B]"
            >
              <Globe className="w-3.5 h-3.5 text-[#C6A66B]" />
              {isAr ? 'English' : 'العربية'}
            </button>
            <span className="text-xs font-semibold text-[#C6A66B] tabular-nums">
              {isAr ? `المرحلة ${step} / 5` : `Step ${step} / 5`}
            </span>
          </div>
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
          <div className="space-y-6 animate-rukn-enter">
            {/* Arabic 4-part name */}
            <div>
              <h3 className="text-sm font-bold text-[#172C46] dark:text-white mb-3">
                {isAr ? '1) الاسم الرباعي باللغة العربية' : '1) Four-Part Full Name (Arabic)'}
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                    {isAr ? 'الاسم الأول *' : 'First Name (AR) *'}
                  </label>
                  <input
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    dir="rtl"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                    placeholder="أحمد"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                    {isAr ? 'اسم الأب *' : "Father's Name (AR) *"}
                  </label>
                  <input
                    value={fatherName}
                    onChange={(e) => setFatherName(e.target.value)}
                    dir="rtl"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                    placeholder="محمد"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                    {isAr ? 'اسم الجد *' : "Grandfather's Name (AR) *"}
                  </label>
                  <input
                    value={grandfatherName}
                    onChange={(e) => setGrandfatherName(e.target.value)}
                    dir="rtl"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                    placeholder="محمود"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                    {isAr ? 'اسم العائلة *' : 'Family Name (AR) *'}
                  </label>
                  <input
                    value={familyName}
                    onChange={(e) => setFamilyName(e.target.value)}
                    dir="rtl"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                    placeholder="الخطيب"
                  />
                </div>
              </div>
            </div>

            {/* Mandatory 4 separate English name fields + auto-assembled Full Name (EN) */}
            <div className="p-4 rounded-2xl border border-[#C6A66B]/30 bg-[#F8F7F3]/70 dark:bg-[#0B1523]/70 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[#172C46] dark:text-white">
                  {isAr
                    ? '2) الاسم الرباعي بالإنجليزية (4 حقول منفصلة — أحرف إنجليزية فقط)'
                    : '2) Four-Part English Name (4 Separate Fields — Latin Letters Only)'}
                </h3>
                <span className="text-[11px] font-semibold text-[#C6A66B]">
                  {isAr ? 'مطلوب لمطابقة الأنظمة المالية والبنكية' : 'Required for banking & wallet compliance'}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                    {isAr ? 'الاسم الأول (EN) *' : 'First Name *'}
                  </label>
                  <input
                    value={firstNameEn}
                    onChange={(e) => setFirstNameEn(e.target.value)}
                    dir="ltr"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-sm font-mono-tabular"
                    placeholder="Ahmad"
                  />
                  {renderEnFieldStatus(firstNameEn, englishPartChecks.first)}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                    {isAr ? 'اسم الأب (EN) *' : "Father's Name *"}
                  </label>
                  <input
                    value={fatherNameEn}
                    onChange={(e) => setFatherNameEn(e.target.value)}
                    dir="ltr"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-sm font-mono-tabular"
                    placeholder="Mohammad"
                  />
                  {renderEnFieldStatus(fatherNameEn, englishPartChecks.father)}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                    {isAr ? 'اسم الجد (EN) *' : "Grandfather's Name *"}
                  </label>
                  <input
                    value={grandfatherNameEn}
                    onChange={(e) => setGrandfatherNameEn(e.target.value)}
                    dir="ltr"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-sm font-mono-tabular"
                    placeholder="Mahmoud"
                  />
                  {renderEnFieldStatus(grandfatherNameEn, englishPartChecks.grandfather)}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                    {isAr ? 'اسم العائلة (EN) *' : 'Family Name *'}
                  </label>
                  <input
                    value={familyNameEn}
                    onChange={(e) => setFamilyNameEn(e.target.value)}
                    dir="ltr"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-white dark:bg-[#122238] text-sm font-mono-tabular"
                    placeholder="Al-Khatib"
                  />
                  {renderEnFieldStatus(familyNameEn, englishPartChecks.family)}
                </div>
              </div>

              <div className="pt-1">
                <label className="block text-[11px] font-semibold text-[#172C46]/70 dark:text-slate-300 mb-1">
                  {isAr ? 'الاسم الرباعي الكامل بالإنجليزية (تجميع تلقائي)' : 'Full Name (Four Parts) in English'}
                </label>
                <input
                  readOnly
                  value={fullNameEnPreview}
                  dir="ltr"
                  placeholder="First Father Grandfather Family"
                  className="w-full px-3.5 py-2 rounded-xl border border-[#172C46]/10 dark:border-white/10 bg-[#EEF1F5] dark:bg-[#09121E] text-sm font-bold text-[#172C46] dark:text-[#C6A66B] font-mono-tabular"
                />
              </div>
            </div>

            {/* Country + Identity & Demographics */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3 className="text-sm font-bold text-[#172C46] dark:text-white">
                  {isAr ? '3) الدولة وبيانات الهوية والإقامة' : '3) Country, National Identity & Residence'}
                </h3>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => handleCountrySelect('PS')}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-colors ${
                      country === 'PS'
                        ? 'border-[#C6A66B] bg-[#C6A66B]/18 text-[#172C46] dark:text-white'
                        : 'border-[#172C46]/15 dark:border-white/15 opacity-75'
                    }`}
                  >
                    فلسطين (+970 / +972)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCountrySelect('EG')}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-colors ${
                      country === 'EG'
                        ? 'border-[#C6A66B] bg-[#C6A66B]/18 text-[#172C46] dark:text-white'
                        : 'border-[#172C46]/15 dark:border-white/15 opacity-75'
                    }`}
                  >
                    مصر (+20)
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                    {country === 'EG'
                      ? isAr
                        ? 'الرقم القومي المصري (14 رقماً) *'
                        : 'Egyptian National ID (14 digits) *'
                      : isAr
                        ? 'رقم الهوية الفلسطينية (9 أرقام) *'
                        : 'Palestinian National ID (9 digits) *'}
                  </label>
                  <input
                    value={nationalId}
                    onChange={(e) => setNationalId(e.target.value.replace(/\D/g, '').slice(0, 14))}
                    dir="ltr"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                    placeholder={country === 'EG' ? '14 digits' : '9 digits'}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                    {isAr ? 'تاريخ الميلاد *' : 'Date of Birth *'}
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
                    {isAr ? 'الجنس *' : 'Gender *'}
                  </label>
                  <select
                    value={gender}
                    onChange={(e) => setGender(e.target.value as 'MALE' | 'FEMALE')}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                  >
                    <option value="MALE">{isAr ? 'ذكر' : 'Male'}</option>
                    <option value="FEMALE">{isAr ? 'أنثى' : 'Female'}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                    {isAr ? 'الجنسية' : 'Nationality'}
                  </label>
                  <input
                    value={nationality}
                    onChange={(e) => setNationality(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                    {isAr ? 'مكان الميلاد' : 'Place of Birth'}
                  </label>
                  <input
                    value={placeOfBirth}
                    onChange={(e) => setPlaceOfBirth(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                    {isAr ? 'الحالة الاجتماعية' : 'Marital Status'}
                  </label>
                  <select
                    value={maritalStatus}
                    onChange={(e) =>
                      setMaritalStatus(e.target.value as 'SINGLE' | 'MARRIED' | 'DIVORCED' | 'WIDOWED')
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                  >
                    <option value="SINGLE">{isAr ? 'أعزب / عزباء' : 'Single'}</option>
                    <option value="MARRIED">{isAr ? 'متزوج / متزوجة' : 'Married'}</option>
                    <option value="DIVORCED">{isAr ? 'مطلق / مطلقة' : 'Divorced'}</option>
                    <option value="WIDOWED">{isAr ? 'أرمل / أرملة' : 'Widowed'}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                    {isAr ? 'المدينة / المحافظة *' : 'City / Governorate *'}
                  </label>
                  <input
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                    {isAr ? 'المنطقة / الحي' : 'District / Area'}
                  </label>
                  <input
                    value={district}
                    onChange={(e) => setDistrict(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                    {isAr ? 'العنوان التفصيلي' : 'Detailed Address'}
                  </label>
                  <input
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                    placeholder={isAr ? 'الشارع / البناية' : 'Street / Building'}
                  />
                </div>
              </div>
            </div>

            {/* Employment & Source of Income */}
            <div>
              <h3 className="text-sm font-bold text-[#172C46] dark:text-white mb-3 flex items-center gap-2">
                <Briefcase className="w-4 h-4 text-[#C6A66B]" />
                {isAr ? '4) العمل ومصدر الدخل (متطلبات الامتثال المالي)' : '4) Employment & Source of Income'}
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                    {isAr ? 'الوضع الوظيفي' : 'Employment Status'}
                  </label>
                  <select
                    value={employmentStatus}
                    onChange={(e) =>
                      setEmploymentStatus(
                        e.target.value as
                          | 'EMPLOYED'
                          | 'SELF_EMPLOYED'
                          | 'BUSINESS_OWNER'
                          | 'STUDENT'
                          | 'UNEMPLOYED'
                          | 'RETIRED'
                      )
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                  >
                    <option value="EMPLOYED">{isAr ? 'موظف' : 'Employed'}</option>
                    <option value="SELF_EMPLOYED">{isAr ? 'عمل حر' : 'Self-Employed'}</option>
                    <option value="BUSINESS_OWNER">{isAr ? 'صاحب عمل / تاجر' : 'Business Owner'}</option>
                    <option value="STUDENT">{isAr ? 'طالب' : 'Student'}</option>
                    <option value="RETIRED">{isAr ? 'متقاعد' : 'Retired'}</option>
                    <option value="UNEMPLOYED">{isAr ? 'غير عامل حالياً' : 'Unemployed'}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                    {isAr ? 'المهنة / المسمى الوظيفي' : 'Occupation / Title'}
                  </label>
                  <input
                    value={occupation}
                    onChange={(e) => setOccupation(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                    placeholder={isAr ? 'مثال: مهندس برمجيات' : 'e.g. Software Engineer'}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                    {isAr ? 'جهة العمل' : 'Employer Name'}
                  </label>
                  <input
                    value={employerName}
                    onChange={(e) => setEmployerName(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                    placeholder={isAr ? 'اسم الشركة أو المؤسسة' : 'Company or institution'}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#172C46] dark:text-slate-200 mb-1.5">
                    {isAr ? 'مصدر الدخل الرئيسي' : 'Primary Source of Income'}
                  </label>
                  <input
                    value={sourceOfIncome}
                    onChange={(e) => setSourceOfIncome(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm"
                    placeholder={isAr ? 'راتب شهري / تجارة / تحويلات' : 'Monthly Salary / Trade'}
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={validateStage1AndProceed}
                className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-[#172C46] text-white text-sm font-semibold hover:bg-[#1f3b5c] transition-colors"
              >
                {isAr ? 'التالي: بيانات الهاتف والشبكة' : 'Next: Phone & Telecom'}
                {isAr ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
              </button>
            </div>
          </div>
        )}

        {/* STAGE 2 */}
        {step === 2 && (
          <div className="space-y-5 animate-rukn-enter">
            <div className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#172C46] dark:text-white mb-1.5">
                <Phone className="w-4 h-4 text-[#C6A66B]" />
                {isAr
                  ? 'التحقق من رقم الجوال عبر SMS OTP (تطبيع E.164)'
                  : 'Mobile Verification via SMS OTP (E.164 Normalized)'}
              </div>
              <p className="text-xs text-[#172C46]/65 dark:text-slate-400">
                {isAr
                  ? 'يتم إرسال رمز تحقق من 6 أرقام صالح لمدة 5 دقائق وبحد أقصى 5 محاولات.'
                  : 'A 6-digit verification code is sent via SMS, valid for 5 minutes (max 5 attempts).'}
              </p>
            </div>

            {/* Country & Telecom operator selection */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-[#172C46] dark:text-slate-200 flex items-center gap-1.5">
                  <Smartphone className="w-3.5 h-3.5 text-[#C6A66B]" />
                  {isAr ? 'الدولة ومشغل شبكة الاتصالات (Telecom Operator) *' : 'Country & Telecom Operator *'}
                </label>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleCountrySelect('PS')}
                    className={`px-3 py-1 rounded-lg border text-xs font-bold ${
                      country === 'PS'
                        ? 'border-[#C6A66B] bg-[#C6A66B]/15 text-[#172C46] dark:text-white'
                        : 'border-[#172C46]/15 dark:border-white/15 opacity-70'
                    }`}
                  >
                    فلسطين (+970/+972)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCountrySelect('EG')}
                    className={`px-3 py-1 rounded-lg border text-xs font-bold ${
                      country === 'EG'
                        ? 'border-[#C6A66B] bg-[#C6A66B]/15 text-[#172C46] dark:text-white'
                        : 'border-[#172C46]/15 dark:border-white/15 opacity-70'
                    }`}
                  >
                    مصر (+20)
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {(country === 'EG'
                  ? [
                      { id: 'VODAFONE_EG' as const, labelAr: 'فودافون مصر (010)', labelEn: 'Vodafone EG (010)', hint: '010' },
                      { id: 'ETISALAT_EG' as const, labelAr: 'اتصالات مصر (011)', labelEn: 'Etisalat EG (011)', hint: '011' },
                      { id: 'ORANGE_EG' as const, labelAr: 'أورانج مصر (012)', labelEn: 'Orange EG (012)', hint: '012' },
                      { id: 'WE_EG' as const, labelAr: 'المصرية للاتصالات WE (015)', labelEn: 'WE Egypt (015)', hint: '015' },
                      { id: 'OTHER' as const, labelAr: 'شبكة أخرى', labelEn: 'Other', hint: 'Other' },
                    ]
                  : [
                      { id: 'JAWWAL' as const, labelAr: 'جوال فلسطين (Jawwal)', labelEn: 'Jawwal (059)', hint: '059' },
                      { id: 'OOREDOO' as const, labelAr: 'أوريدو فلسطين (Ooredoo)', labelEn: 'Ooredoo (056)', hint: '056' },
                      { id: 'OTHER' as const, labelAr: 'شبكة أخرى', labelEn: 'Other Operator', hint: 'Other' },
                    ]
                ).map((op) => (
                  <button
                    key={op.id}
                    type="button"
                    onClick={() => {
                      setTelecomOperator(op.id);
                      setTelecomManuallySelected(true);
                    }}
                    className={`px-3.5 py-2.5 rounded-xl border text-xs font-bold flex items-center justify-between transition-colors ${
                      telecomOperator === op.id
                        ? 'border-[#C6A66B] bg-[#C6A66B]/15 text-[#172C46] dark:text-white'
                        : 'border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-[#172C46]/70 dark:text-slate-300'
                    }`}
                  >
                    <span>{isAr ? op.labelAr : op.labelEn}</span>
                    <span className="font-mono-tabular text-[11px] opacity-70">{op.hint}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1.5">
                  {isAr ? 'رمز الدولة' : 'Country Code'}
                </label>
                <select
                  value={countryCode}
                  onChange={(e) => {
                    const code = e.target.value;
                    setCountryCode(code);
                    setCountry(code === '+20' ? 'EG' : 'PS');
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                >
                  <option value="+970">{isAr ? '+970 (فلسطين)' : '+970 (Palestine)'}</option>
                  <option value="+972">{isAr ? '+972 (فلسطين)' : '+972 (Palestine)'}</option>
                  <option value="+20">{isAr ? '+20 (جمهورية مصر العربية)' : '+20 (Egypt)'}</option>
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold mb-1.5">
                  {isAr ? 'رقم الجوال *' : 'Mobile Number *'}
                </label>
                <div className="flex gap-2">
                  <input
                    value={phoneRaw}
                    onChange={(e) => handlePhoneChange(e.target.value)}
                    className="flex-1 px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-sm font-mono-tabular"
                    placeholder={country === 'EG' ? '010XXXXXXXX' : '059XXXXXXX'}
                    dir="ltr"
                  />
                  <button
                    type="button"
                    onClick={handleSendOtp}
                    disabled={loading || !phoneRaw.trim() || resendCooldownSec > 0}
                    className="px-4 py-2.5 rounded-xl bg-[#C6A66B] text-[#172C46] text-sm font-bold hover:bg-[#b59457] disabled:opacity-50 whitespace-nowrap"
                  >
                    {loading
                      ? isAr
                        ? 'جاري الإرسال...'
                        : 'Sending...'
                      : resendCooldownSec > 0
                        ? isAr
                          ? `إعادة بعد ${resendCooldownSec}ث`
                          : `Wait ${resendCooldownSec}s`
                        : challengeId
                          ? isAr
                            ? 'إعادة إرسال OTP'
                            : 'Resend OTP'
                          : isAr
                            ? 'إرسال رمز OTP'
                            : 'Send OTP'}
                  </button>
                </div>
              </div>
            </div>

            {challengeId && (
              <div className="p-4 rounded-xl border border-[#C6A66B]/40 bg-[#C6A66B]/5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-[#172C46] dark:text-slate-200">
                    {isAr ? 'تم إرسال رسالة رسمية إلى:' : 'Verification SMS sent to:'}{' '}
                    <strong className="font-mono-tabular">{maskedPhone}</strong>
                  </span>
                  <div className="flex items-center gap-3">
                    <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                      {isAr ? `المحاولات المتبقية: ${otpAttemptsLeft}/5` : `Attempts left: ${otpAttemptsLeft}/5`}
                    </span>
                    {smsMessageId && (
                      <span className="text-emerald-700 dark:text-emerald-300 font-mono-tabular">
                        {smsSenderName || 'TweetSMS'} · #{smsMessageId}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                  <div className="flex items-center justify-center gap-2 flex-1" dir="ltr">
                    {otpDigits.map((digit, idx) => (
                      <input
                        key={idx}
                        ref={(el) => {
                          otpRefs.current[idx] = el;
                        }}
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={digit}
                        onChange={(e) => {
                          const raw = e.target.value.replace(/\D/g, '');
                          if (raw.length > 1) {
                            const next = raw.slice(0, 6).split('');
                            while (next.length < 6) next.push('');
                            setOtpDigits(next);
                            otpRefs.current[Math.min(5, raw.length - 1)]?.focus();
                            return;
                          }
                          const next = [...otpDigits];
                          next[idx] = raw;
                          setOtpDigits(next);
                          if (raw && idx < 5) otpRefs.current[idx + 1]?.focus();
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Backspace' && !otpDigits[idx] && idx > 0) {
                            otpRefs.current[idx - 1]?.focus();
                          }
                        }}
                        className="w-11 h-12 rounded-xl border border-[#172C46]/25 dark:border-white/25 bg-white dark:bg-[#0B1523] text-center text-lg font-bold font-mono-tabular focus:border-[#C6A66B] outline-none"
                        aria-label={`OTP digit ${idx + 1}`}
                      />
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={handleVerifyOtp}
                    disabled={loading || otpInput.length !== 6}
                    className="px-5 py-3 rounded-xl bg-[#172C46] text-white text-sm font-semibold hover:bg-[#1f3b5c] disabled:opacity-50 whitespace-nowrap"
                  >
                    {isAr ? 'تأكيد الرمز' : 'Verify Code'}
                  </button>
                </div>
              </div>
            )}

            <div className="flex justify-between pt-4">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 text-sm font-medium"
              >
                {isAr ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
                {isAr ? 'السابق' : 'Back'}
              </button>
            </div>
          </div>
        )}

        {/* STAGE 3 */}
        {step === 3 && (
          <div className="space-y-4 animate-rukn-enter">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold mb-1.5">
                  {isAr ? 'اسم المستخدم (Username) *' : 'Username *'}
                </label>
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
                  <Lock className="w-3.5 h-3.5 inline mx-1 text-[#C6A66B]" />
                  {isAr ? 'رمز الدخول السريع PIN (4 أرقام) *' : '4-Digit Security PIN *'}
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
                <label className="block text-xs font-semibold mb-1.5">
                  {isAr ? 'تأكيد رمز PIN *' : 'Confirm PIN *'}
                </label>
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
                  {isAr ? (
                    <>
                      أوافق على الاشتراك الشهري لخدمة إشعارات SMS بقيمة <strong>5.00 ₪ شهرياً</strong> وفق سياسة الخصم من الرصيد المتاح المسموح دون رصيد سالب.
                    </>
                  ) : (
                    <>
                      I agree to the monthly SMS alerts subscription (<strong>5.00 ILS/month</strong>) deducted from available balance without negative balance.
                    </>
                  )}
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
                  {isAr
                    ? 'أوافق على إظهار الرصيد المتبقي ضمن رسائل SMS لتأكيد التحويلات المالية (اختياري).'
                    : 'Include remaining wallet balance in financial confirmation SMS notifications (optional).'}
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
                  {isAr
                    ? 'أوافق على الشروط والأحكام وسياسة الخصوصية وإجراءات الامتثال الخاصة بمنظومة NABD CASH – نبض كاش، وأقر بصحة بياناتي الشخصية المقدمة. *'
                    : 'I accept the Terms, Privacy Policy, and KYC Compliance terms of NABD CASH, and certify that my information is accurate. *'}
                </span>
              </label>
            </div>

            <div className="flex justify-between pt-4">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 text-sm font-medium"
              >
                {isAr ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
                {isAr ? 'السابق' : 'Back'}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (username.trim().length < 3) {
                    setError(
                      isAr ? 'اسم المستخدم يجب أن لا يقل عن 3 أحرف' : 'Username must be at least 3 characters'
                    );
                    return;
                  }
                  if (!/^\d{4}$/.test(pin) || pin !== confirmPin) {
                    setError(
                      isAr
                        ? 'يجب إدخال رمز PIN من 4 أرقام وتأكيده بشكل متطابق'
                        : 'Please enter matching 4-digit PIN codes'
                    );
                    return;
                  }
                  if (!termsAccepted) {
                    setError(
                      isAr
                        ? 'يرجى الموافقة على الشروط والأحكام وسياسة الخصوصية'
                        : 'Please accept the Terms and Privacy Policy'
                    );
                    return;
                  }
                  setError('');
                  setStep(4);
                }}
                className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-[#172C46] text-white text-sm font-semibold hover:bg-[#1f3b5c]"
              >
                {isAr ? 'التالي: توثيق الهوية' : 'Next: KYC Documents'}
                {isAr ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
              </button>
            </div>
          </div>
        )}

        {/* STAGE 4 */}
        {step === 4 && (
          <div className="space-y-5 animate-rukn-enter">
            <div className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#C6A66B]/30 text-xs text-[#172C46]/80 dark:text-slate-300 leading-relaxed">
              {isAr
                ? 'تُحفظ صور الهوية والصورة الشخصية ضمن خزنة توثيق معزولة ومضغوطة تلقائياً لعرضها على موظف الامتثال (KYC) أثناء المطابقة البصرية المباشرة.'
                : 'ID photos and selfie are automatically compressed and stored securely in an isolated compliance vault for KYC officer verification.'}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {(
                [
                  {
                    slot: 'front' as const,
                    title: isAr ? 'صورة الهوية (الأمام)' : 'National ID (Front)',
                    subtitle: isAr ? 'الوجه الأمامي بوضوح كامل' : 'Clear front side photo',
                    dataUrl: idFrontDataUrl,
                    meta: idFrontMeta,
                    done: idFrontUploaded,
                  },
                  {
                    slot: 'back' as const,
                    title: isAr ? 'صورة الهوية (الخلف)' : 'National ID (Back)',
                    subtitle: isAr ? 'الوجه الخلفي والباركود' : 'Clear back side & barcode',
                    dataUrl: idBackDataUrl,
                    meta: idBackMeta,
                    done: idBackUploaded,
                  },
                  {
                    slot: 'selfie' as const,
                    title: isAr ? 'صورة شخصية للمطابقة' : 'Verification Selfie',
                    subtitle: isAr ? 'صورة واضحة للوجه (Selfie)' : 'Clear face photo',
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
                        <img src={docItem.dataUrl} alt={docItem.title} className="w-full h-full object-cover" />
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
                        {isAr ? 'استبدال الصورة' : 'Replace Image'}
                      </div>
                    </div>
                  ) : (
                    <div className="py-5 space-y-2">
                      <Camera className="w-8 h-8 text-[#C6A66B] mx-auto" />
                      <div className="text-sm font-semibold text-[#172C46] dark:text-white">{docItem.title}</div>
                      <div className="text-xs text-[#172C46]/60 dark:text-slate-400">
                        {compressingSlot === docItem.slot
                          ? isAr
                            ? 'جاري الضغط والمعالجة...'
                            : 'Compressing & processing...'
                          : docItem.subtitle}
                      </div>
                    </div>
                  )}
                </label>
              ))}
            </div>

            <div className="flex justify-between pt-4">
              <button
                type="button"
                onClick={() => setStep(3)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 text-sm font-medium"
              >
                {isAr ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
                {isAr ? 'السابق' : 'Back'}
              </button>
              <button
                type="button"
                onClick={handleSubmitRegistration}
                disabled={loading}
                className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-[#C6A66B] text-[#172C46] text-sm font-bold hover:bg-[#b59457] disabled:opacity-50"
              >
                <UserCheck className="w-4 h-4" />
                {loading
                  ? isAr
                    ? 'جاري إرسال الطلب...'
                    : 'Submitting...'
                  : isAr
                    ? 'إرسال طلب التوثيق للإدارة'
                    : 'Submit KYC Verification'}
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
              {isAr
                ? 'تم استلام طلب إنشاء حسابك بنجاح، وسيتم مراجعة بياناتك من الإدارة وإشعارك عند اكتمال التوثيق.'
                : 'Your registration request has been submitted and is pending administrative KYC review.'}
            </h3>
            {fullNameEnPreview && (
              <div className="text-xs font-mono-tabular text-[#C6A66B] font-bold">{fullNameEnPreview}</div>
            )}
            {createdNumbers && (
              <div className="max-w-md mx-auto p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 text-sm space-y-1.5 font-mono-tabular">
                <div className="flex justify-between">
                  <span className="text-[#172C46]/65 dark:text-slate-400">
                    {isAr ? 'رقم الحساب:' : 'Account Number:'}
                  </span>
                  <span className="font-bold text-[#172C46] dark:text-white">{createdNumbers.accountNumber}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#172C46]/65 dark:text-slate-400">
                    {isAr ? 'رقم المحفظة:' : 'Wallet Number:'}
                  </span>
                  <span className="font-bold text-[#172C46] dark:text-white">{createdNumbers.walletNumber}</span>
                </div>
              </div>
            )}
            <p className="text-xs text-[#172C46]/65 dark:text-slate-400 max-w-md mx-auto">
              {isAr
                ? 'ملاحظة امتثال: لا يسمح بالتحويل أو استقبال الأموال قبل اعتماد التوثيق وتفعيل الحساب من موظف KYC.'
                : 'Compliance Notice: Transfers and incoming funds remain disabled until KYC approval.'}
            </p>
            <button
              type="button"
              onClick={onCompleted}
              className="px-7 py-2.5 rounded-xl bg-[#172C46] text-white text-sm font-semibold hover:bg-[#1f3b5c]"
            >
              {isAr ? 'الانتقال إلى لوحة المحفظة' : 'Continue to Wallet Portal'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
