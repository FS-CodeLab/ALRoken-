import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Columns,
  Eye,
  FileCheck2,
  Maximize2,
  RotateCw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  UserCheck,
  X,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { AdminRole, KycStatus } from '../lib/ledgerEngine';
import { isSafeDataImageUrl } from '../lib/imageUtils';
import {
  CustomerAccountDoc,
  CustomerPrivateProfileDoc,
  KycCaseDoc,
  KycMediaBundleDoc,
  fetchCitizenKycMedia,
  logAdminAuditAction,
} from '../lib/ruknService';

interface KycVerificationWorkbenchProps {
  kycCases: KycCaseDoc[];
  customers: CustomerAccountDoc[];
  selectedKycCase: KycCaseDoc | null;
  selectedPrivateProfile: CustomerPrivateProfileDoc | null;
  canApproveKyc: boolean;
  adminUid: string;
  adminEmail: string;
  adminRole: AdminRole;
  busy: boolean;
  onSelectCase: (kc: KycCaseDoc) => void;
  onDecideCase: (params: {
    decision: 'VERIFIED' | 'REJECTED' | 'SUSPENDED' | 'UNDER_REVIEW';
    note: string;
    rejectionReason: string;
    requestedCorrection: string;
    decisionReasonCode: string;
    checklistSummary: string;
  }) => Promise<void>;
}

const PRESET_REJECTION_REASONS: Array<{ code: string; label: string; correction: string }> = [
  {
    code: 'BLURRY_ID',
    label: 'صورة الهوية غير واضحة أو مقصوصة الأطراف',
    correction: 'يرجى إعادة تصوير الوجه الأمامي والخلفي للهوية بإضاءة واضحة ودون قص الأطراف.',
  },
  {
    code: 'SELFIE_MISMATCH',
    label: 'عدم تطابق الصورة الشخصية (Selfie) مع صورة الهوية',
    correction: 'يرجى التقاط صورة شخصية حديثة وواضحة للوجه مباشرة دون فلاتر أو تغطية.',
  },
  {
    code: 'DATA_MISMATCH',
    label: 'تعارض في الاسم الرباعي أو رقم الهوية مع الوثيقة',
    correction: 'البيانات المدخلة لا تطابق الوثيقة المرفقة؛ يرجى مراجعة الرقم الوطني والاسم.',
  },
  {
    code: 'MISSING_BACK',
    label: 'صورة الوجه الخلفي للهوية مفقودة أو غير مقروءة',
    correction: 'يرجى إرفاق صورة واضحة للوجه الخلفي للهوية الوطنية شاملاً الباركود.',
  },
];

type InspectDocSlot = 'front' | 'back' | 'selfie';

export const KycVerificationWorkbench: React.FC<KycVerificationWorkbenchProps> = ({
  kycCases,
  customers,
  selectedKycCase,
  selectedPrivateProfile,
  canApproveKyc,
  adminUid,
  adminEmail,
  adminRole,
  busy,
  onSelectCase,
  onDecideCase,
}) => {
  const [statusFilter, setStatusFilter] = useState<'ALL' | KycStatus>('ALL');
  const [searchTerm, setSearchTerm] = useState('');

  const [kycMedia, setKycMedia] = useState<KycMediaBundleDoc | null>(null);
  const [loadingMedia, setLoadingMedia] = useState(false);

  // Forensic lightbox state
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [activeSlot, setActiveSlot] = useState<InspectDocSlot>('front');
  const [compareSideBySide, setCompareSideBySide] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);

  // Compliance 4-point checklist
  const [checkFaceMatch, setCheckFaceMatch] = useState(false);
  const [checkDocsClear, setCheckDocsClear] = useState(false);
  const [checkIdentityMatch, setCheckIdentityMatch] = useState(false);
  const [checkPhoneRiskOk, setCheckPhoneRiskOk] = useState(false);

  // Decision controls
  const [reasonCode, setReasonCode] = useState('');
  const [rejectionReason, setRejectionReason] = useState('');
  const [requestedCorrection, setRequestedCorrection] = useState('');
  const [note, setNote] = useState('');
  const [localError, setLocalError] = useState('');

  const loggedAuditRef = useRef<Set<string>>(new Set());

  const filteredCases = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return kycCases.filter((kc) => {
      if (statusFilter !== 'ALL' && kc.status !== statusFilter) return false;
      if (!q) return true;
      return (
        kc.fullName.toLowerCase().includes(q) ||
        (kc.nationalIdLast4 || '').toLowerCase().includes(q) ||
        (kc.city || '').toLowerCase().includes(q) ||
        kc.uid.toLowerCase().includes(q)
      );
    });
  }, [kycCases, statusFilter, searchTerm]);

  const selectedAccount = useMemo(
    () => (selectedKycCase ? customers.find((c) => c.uid === selectedKycCase.uid) || null : null),
    [customers, selectedKycCase]
  );

  // Load KYC photos whenever selected case changes & reset checklist cleanly
  useEffect(() => {
    setLocalError('');
    setCheckFaceMatch(false);
    setCheckDocsClear(false);
    setCheckIdentityMatch(false);
    setCheckPhoneRiskOk(false);
    setReasonCode(selectedKycCase?.decisionReasonCode || '');
    setRejectionReason(selectedKycCase?.rejectionReason || '');
    setRequestedCorrection(selectedKycCase?.requestedCorrection || '');
    setNote(selectedKycCase?.reviewerNote || '');

    if (!selectedKycCase) {
      setKycMedia(null);
      return;
    }

    let cancelled = false;
    setLoadingMedia(true);
    fetchCitizenKycMedia(selectedKycCase.uid)
      .then((bundle) => {
        if (cancelled) return;
        setKycMedia(bundle);
        if (bundle && !loggedAuditRef.current.has(selectedKycCase.uid)) {
          loggedAuditRef.current.add(selectedKycCase.uid);
          logAdminAuditAction({
            actorUid: adminUid,
            actorEmail: adminEmail,
            actorRole: adminRole,
            action: 'VIEW_KYC_DOCUMENTS',
            targetType: 'KYC_MEDIA',
            targetId: selectedKycCase.uid,
            reason: `معاينة وثائق وصورة الهوية للعميل ${selectedKycCase.fullName}`,
          });
        }
      })
      .catch(() => {
        if (!cancelled) setKycMedia(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingMedia(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedKycCase, adminUid, adminEmail, adminRole]);

  const checklistScore =
    Number(checkFaceMatch) +
    Number(checkDocsClear) +
    Number(checkIdentityMatch) +
    Number(checkPhoneRiskOk);

  const checklistSummary = `FACE:${checkFaceMatch ? 1 : 0}|DOCS:${checkDocsClear ? 1 : 0}|ID:${checkIdentityMatch ? 1 : 0}|RISK:${checkPhoneRiskOk ? 1 : 0}`;

  const openLightbox = (slot: InspectDocSlot, sideBySide = false) => {
    setActiveSlot(slot);
    setCompareSideBySide(sideBySide);
    setZoom(1);
    setRotation(0);
    setBrightness(100);
    setContrast(100);
    setLightboxOpen(true);
  };

  const resetTransform = () => {
    setZoom(1);
    setRotation(0);
    setBrightness(100);
    setContrast(100);
  };

  const getStatusLabel = (status: KycStatus) => {
    switch (status) {
      case 'VERIFIED':
        return 'موثق ومعتمد';
      case 'REJECTED':
        return 'مرفوض';
      case 'SUSPENDED':
        return 'موقوف';
      case 'UNDER_REVIEW':
        return 'قيد المراجعة';
      default:
        return status;
    }
  };

  const getStatusColor = (status: KycStatus) => {
    switch (status) {
      case 'VERIFIED':
        return 'text-emerald-700 dark:text-emerald-300';
      case 'REJECTED':
      case 'SUSPENDED':
        return 'text-red-700 dark:text-red-300';
      default:
        return 'text-amber-700 dark:text-amber-300';
    }
  };

  const docCards = [
    {
      slot: 'selfie' as const,
      title: 'الصورة الشخصية الحية (Selfie)',
      subtitle: 'للمقارنة البيومترية المباشرة مع صورة الهوية',
      url: kycMedia?.selfieDataUrl,
      meta: kycMedia?.selfieMeta,
      uploadedFlag: selectedPrivateProfile?.selfieUploaded,
    },
    {
      slot: 'front' as const,
      title: 'بطاقة الهوية (الوجه الأمامي)',
      subtitle: 'الرقم الوطني · الصورة الشخصية · الاسم الرباعي',
      url: kycMedia?.idFrontDataUrl,
      meta: kycMedia?.idFrontMeta,
      uploadedFlag: selectedPrivateProfile?.idFrontUploaded,
    },
    {
      slot: 'back' as const,
      title: 'بطاقة الهوية (الوجه الخلفي)',
      subtitle: 'العنوان · الأختام الرسمية · الرمز الشريطي',
      url: kycMedia?.idBackDataUrl,
      meta: kycMedia?.idBackMeta,
      uploadedFlag: selectedPrivateProfile?.idBackUploaded,
    },
  ];

  const handleDecisionClick = async (
    decision: 'VERIFIED' | 'REJECTED' | 'SUSPENDED' | 'UNDER_REVIEW'
  ) => {
    setLocalError('');
    if (decision === 'VERIFIED' && checklistScore < 4) {
      setLocalError('يرجى استيفاء بنود قائمة التحقق الأربعة (المطابقة البيومترية والوثائق) قبل اعتماد التوثيق');
      return;
    }
    if ((decision === 'REJECTED' || decision === 'SUSPENDED') && !rejectionReason.trim()) {
      setLocalError('يرجى تحديد سبب الرفض أو التعليق من القائمة الجاهزة أو كتابة السبب');
      return;
    }
    if (decision === 'UNDER_REVIEW' && !requestedCorrection.trim()) {
      setLocalError('يرجى توضيح التصحيح المطلوب من المواطن لإعادة الرفع');
      return;
    }

    await onDecideCase({
      decision,
      note,
      rejectionReason,
      requestedCorrection,
      decisionReasonCode: reasonCode,
      checklistSummary,
    });
  };

  const activeDocMeta = docCards.find((d) => d.slot === activeSlot);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left Queue Sidebar */}
      <div className="lg:col-span-4 bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-4 flex flex-col max-h-[820px]">
        <div className="space-y-3 pb-3 border-b border-[#172C46]/10 dark:border-white/10">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-sm text-[#172C46] dark:text-white">
              طابور تدقيق الهوية KYC
            </h3>
            <span className="text-xs font-mono-tabular text-[#C6A66B] font-bold">
              {filteredCases.length} ملف
            </span>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#172C46]/45 dark:text-slate-400 absolute top-1/2 -translate-y-1/2 right-3" />
            <input
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="بحث بالاسم أو آخر 4 أرقام أو المدينة..."
              className="w-full pr-9 pl-3 py-2 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
            />
          </div>

          <div className="flex flex-wrap gap-1.5 text-[11px]">
            {(
              [
                { id: 'ALL', label: 'الكل' },
                { id: 'UNDER_REVIEW', label: 'قيد المراجعة' },
                { id: 'VERIFIED', label: 'موثق' },
                { id: 'REJECTED', label: 'مرفوض' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                onClick={() => setStatusFilter(f.id)}
                className={`px-2.5 py-1 rounded-lg font-semibold transition-colors ${
                  statusFilter === f.id
                    ? 'bg-[#172C46] text-white'
                    : 'bg-[#F8F7F3] dark:bg-[#0B1523] text-[#172C46]/70 dark:text-slate-300 hover:border-[#C6A66B]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto space-y-2 pt-3">
          {filteredCases.length === 0 ? (
            <p className="text-xs text-[#172C46]/60 dark:text-slate-400 py-8 text-center">
              لا توجد طلبات مطابقة للبحث أو التصفية.
            </p>
          ) : (
            filteredCases.map((kc) => {
              const isSelected = selectedKycCase?.caseId === kc.caseId;
              return (
                <button
                  key={kc.caseId}
                  onClick={() => onSelectCase(kc)}
                  className={`w-full text-right p-3.5 rounded-xl border transition-colors ${
                    isSelected
                      ? 'border-[#C6A66B] bg-[#C6A66B]/10'
                      : 'border-[#172C46]/10 dark:border-white/10 hover:border-[#C6A66B]/50 bg-[#F8F7F3]/40 dark:bg-[#0B1523]/40'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-bold text-sm text-[#172C46] dark:text-white truncate">
                      {kc.fullName}
                    </div>
                    <span className={`text-[11px] font-bold shrink-0 ${getStatusColor(kc.status)}`}>
                      {getStatusLabel(kc.status)}
                    </span>
                  </div>
                  <div className="mt-1.5 text-[11px] text-[#172C46]/65 dark:text-slate-400 font-mono-tabular">
                    {kc.city || 'غير محدد'} · هوية #{kc.nationalIdLast4 || '****'} ·{' '}
                    {kc.hasMediaImages ? 'صور مرفقة' : 'ملف نصي'}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right Executive Inspection Desk */}
      <div className="lg:col-span-8 bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-5 md:p-6">
        {!selectedKycCase ? (
          <div className="py-24 text-center space-y-3">
            <FileCheck2 className="w-12 h-12 text-[#C6A66B] mx-auto" />
            <h4 className="font-bold text-base text-[#172C46] dark:text-white">
              منصة المطابقة والتحقق التنفيذية (KYC)
            </h4>
            <p className="text-xs text-[#172C46]/60 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
              اختر طلب مواطن من القائمة الجانبية لمعاينة صور الهوية (الأمام والخلف) والصورة الشخصية مقارنةً بالبيانات الوطنية وتنفيذ قرار الامتثال.
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Dossier Header Strip */}
            <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#172C46]/10 dark:border-white/10">
              <div>
                <div className="text-[11px] font-semibold text-[#C6A66B] uppercase tracking-wider">
                  KYC EXECUTIVE DOSSIER
                </div>
                <h3 className="text-lg font-bold text-[#172C46] dark:text-white mt-0.5">
                  {selectedPrivateProfile?.fullName || selectedKycCase.fullName}
                </h3>
                <div className="text-xs text-[#172C46]/65 dark:text-slate-400 font-mono-tabular mt-1">
                  {selectedAccount?.accountNumber || selectedKycCase.uid} · الحالة الحالية:{' '}
                  <span className={`font-bold ${getStatusColor(selectedKycCase.status)}`}>
                    {getStatusLabel(selectedKycCase.status)}
                  </span>
                </div>
              </div>

              {kycMedia && (
                <button
                  onClick={() => openLightbox('front', true)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#172C46] text-white text-xs font-bold hover:bg-[#1f3b5c] transition-colors"
                >
                  <Columns className="w-3.5 h-3.5 text-[#C6A66B]" />
                  مقارنة الوجه والهوية جنباً إلى جنب
                </button>
              )}
            </div>

            {/* Citizen Verified Data Grid */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 p-4 rounded-xl bg-[#F8F7F3] dark:bg-[#0B1523] border border-[#172C46]/10 dark:border-white/10 text-xs">
              <div>
                <div className="text-[11px] text-[#172C46]/55 dark:text-slate-400">رقم الهوية الوطنية</div>
                <div className="font-mono-tabular font-bold text-sm mt-0.5">
                  {selectedPrivateProfile?.nationalId || `****${selectedKycCase.nationalIdLast4 || ''}`}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#172C46]/55 dark:text-slate-400">تاريخ الميلاد والجنس</div>
                <div className="font-mono-tabular font-bold mt-0.5">
                  {selectedPrivateProfile?.birthDate || '—'} ·{' '}
                  {selectedPrivateProfile?.gender === 'FEMALE' ? 'أنثى' : 'ذكر'}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#172C46]/55 dark:text-slate-400">الجوال الموثق</div>
                <div className="font-mono-tabular font-bold mt-0.5" dir="ltr">
                  {selectedPrivateProfile?.phoneE164 || '—'}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#172C46]/55 dark:text-slate-400">المدينة والحي</div>
                <div className="font-bold mt-0.5">
                  {selectedPrivateProfile?.city || selectedKycCase.city || '—'}
                  {selectedPrivateProfile?.district ? ` · ${selectedPrivateProfile.district}` : ''}
                </div>
              </div>
              {selectedPrivateProfile?.address && (
                <div className="col-span-2 md:col-span-3 pt-2 border-t border-[#172C46]/10 dark:border-white/10">
                  <span className="text-[#172C46]/55 dark:text-slate-400">العنوان التفصيلي: </span>
                  <span className="font-medium">{selectedPrivateProfile.address}</span>
                </div>
              )}
              <div className="pt-2 border-t border-[#172C46]/10 dark:border-white/10">
                <span className="text-[#172C46]/55 dark:text-slate-400">تحقق الهاتف: </span>
                <span
                  className={`font-bold ${
                    selectedPrivateProfile?.phoneVerified ? 'text-emerald-600' : 'text-amber-600'
                  }`}
                >
                  {selectedPrivateProfile?.phoneVerified ? 'مؤكد OTP' : 'غير مؤكد'}
                </span>
              </div>
            </div>

            {/* Biometric & Identity Photos Tri-Panel Viewer */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-sm text-[#172C46] dark:text-white flex items-center gap-2">
                  <Eye className="w-4 h-4 text-[#C6A66B]" />
                  صور الهوية والمطابقة الشخصية
                </h4>
                {loadingMedia && (
                  <span className="text-xs text-[#C6A66B]">جاري فك تشفير وتحميل الصور...</span>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {docCards.map((docCard) => {
                  const hasSafeImg = isSafeDataImageUrl(docCard.url);
                  return (
                    <div
                      key={docCard.slot}
                      className="border border-[#172C46]/15 dark:border-white/15 rounded-2xl overflow-hidden bg-[#F8F7F3] dark:bg-[#0B1523] flex flex-col"
                    >
                      <div className="relative h-48 bg-[#0F1E32]/90 flex items-center justify-center overflow-hidden group">
                        {hasSafeImg ? (
                          <>
                            <img
                              src={docCard.url}
                              alt={docCard.title}
                              className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                            />
                            <button
                              onClick={() => openLightbox(docCard.slot, false)}
                              className="absolute bottom-2.5 left-2.5 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F1E32]/85 text-white text-[11px] font-semibold border border-[#C6A66B]/40 hover:bg-[#172C46]"
                            >
                              <Maximize2 className="w-3.5 h-3.5 text-[#C6A66B]" />
                              تكبير وتدقيق
                            </button>
                          </>
                        ) : (
                          <div className="text-center px-4 space-y-2 text-slate-300">
                            <ShieldAlert className="w-8 h-8 text-[#C6A66B]/70 mx-auto" />
                            <div className="text-xs font-semibold">
                              {docCard.uploadedFlag
                                ? 'سجل قديم دون صورة مخزنة'
                                : 'لم تُرفع الصورة بعد'}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              يمكن للموظف طلب إعادة رفع الصورة من المواطن
                            </div>
                          </div>
                        )}
                      </div>
                      <div className="p-3 space-y-1">
                        <div className="text-xs font-bold text-[#172C46] dark:text-white">
                          {docCard.title}
                        </div>
                        <div className="text-[11px] text-[#172C46]/60 dark:text-slate-400">
                          {docCard.subtitle}
                        </div>
                        {docCard.meta && (
                          <div className="text-[10px] font-mono-tabular text-[#C6A66B]">
                            {docCard.meta}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 4-Point Executive Compliance Checklist */}
            <div className="p-4 rounded-xl border border-[#C6A66B]/30 bg-[#C6A66B]/5 space-y-3">
              <div className="flex items-center justify-between text-xs font-bold text-[#172C46] dark:text-white">
                <span>قائمة التحقق الإلزامية قبل اعتماد التوثيق</span>
                <span className="font-mono-tabular text-[#C6A66B]">
                  {checklistScore} / 4 بنود مكتملة
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                {[
                  {
                    checked: checkFaceMatch,
                    toggle: () => setCheckFaceMatch(!checkFaceMatch),
                    label: 'تطابق ملامح الصورة الشخصية (Selfie) مع الهوية الأمامية',
                  },
                  {
                    checked: checkDocsClear,
                    toggle: () => setCheckDocsClear(!checkDocsClear),
                    label: 'وضوح الوجهين الأمامي والخلفي وخلوهما من التعديل أو القص',
                  },
                  {
                    checked: checkIdentityMatch,
                    toggle: () => setCheckIdentityMatch(!checkIdentityMatch),
                    label: 'تطابق الاسم الرباعي ورقم الهوية وتاريخ الميلاد بالوثيقة',
                  },
                  {
                    checked: checkPhoneRiskOk,
                    toggle: () => setCheckPhoneRiskOk(!checkPhoneRiskOk),
                    label: 'تحقق رقم الهاتف (OTP) وخلو الملف من مؤشرات المخاطر',
                  },
                ].map((item, idx) => (
                  <label
                    key={idx}
                    className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer transition-colors ${
                      item.checked
                        ? 'border-emerald-600/35 bg-emerald-500/5 text-[#172C46] dark:text-emerald-200'
                        : 'border-[#172C46]/10 dark:border-white/10 bg-white/70 dark:bg-[#0B1523]/70'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={item.checked}
                      onChange={item.toggle}
                      className="mt-0.5 rounded border-[#172C46]/30"
                    />
                    <span>{item.label}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* Decision Form & Actions */}
            {localError && (
              <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-700 dark:text-red-300 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{localError}</span>
              </div>
            )}

            <div className="space-y-3 pt-2 border-t border-[#172C46]/10 dark:border-white/10">
              <div>
                <div className="text-xs font-bold mb-2 text-[#172C46] dark:text-white">
                  أسباب جاهزة للرفض أو طلب التصحيح (اختيار سريع):
                </div>
                <div className="flex flex-wrap gap-2">
                  {PRESET_REJECTION_REASONS.map((preset) => (
                    <button
                      key={preset.code}
                      type="button"
                      onClick={() => {
                        setReasonCode(preset.code);
                        setRejectionReason(preset.label);
                        setRequestedCorrection(preset.correction);
                      }}
                      className={`px-3 py-1.5 rounded-xl border text-[11px] font-semibold transition-colors ${
                        reasonCode === preset.code
                          ? 'border-[#C6A66B] bg-[#C6A66B]/15 text-[#172C46] dark:text-white'
                          : 'border-[#172C46]/15 dark:border-white/15 hover:border-[#C6A66B]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    سبب الرفض أو التعليق (يرسل للعميل عبر SMS)
                  </label>
                  <input
                    value={rejectionReason}
                    onChange={(e) => setRejectionReason(e.target.value)}
                    placeholder="اكتب السبب الواضح إن تقرر الرفض..."
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    التصحيح المطلوب (يظهر للمواطن لإعادة الرفع)
                  </label>
                  <input
                    value={requestedCorrection}
                    onChange={(e) => setRequestedCorrection(e.target.value)}
                    placeholder="مثال: إعادة تصوير الهوية الأمامية بوضوح..."
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">ملاحظة المدقق الداخلية (Audit Note)</label>
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="توثيق داخلي لمسار الامتثال..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#172C46]/15 dark:border-white/15 bg-[#F8F7F3] dark:bg-[#0B1523] text-xs"
                />
              </div>

              {canApproveKyc ? (
                <div className="flex flex-wrap gap-2.5 pt-2">
                  <button
                    onClick={() => handleDecisionClick('VERIFIED')}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <UserCheck className="w-4 h-4" />
                    اعتماد وتوثيق الحساب (VERIFIED)
                  </button>
                  <button
                    onClick={() => handleDecisionClick('UNDER_REVIEW')}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#C6A66B] text-[#172C46] text-xs font-bold hover:bg-[#b59457] disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    طلب إعادة رفع / تصحيح
                  </button>
                  <button
                    onClick={() => handleDecisionClick('REJECTED')}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-red-600 text-white text-xs font-bold hover:bg-red-700 disabled:opacity-50"
                  >
                    <XCircle className="w-4 h-4" />
                    رفض التوثيق (REJECTED)
                  </button>
                  <button
                    onClick={() => handleDecisionClick('SUSPENDED')}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-amber-600/40 text-amber-700 dark:text-amber-300 text-xs font-bold hover:bg-amber-500/10 disabled:opacity-50"
                  >
                    تعليق الحساب
                  </button>
                </div>
              ) : (
                <p className="text-xs text-amber-700 dark:text-amber-300">
                  صلاحية عرض فقط: دورك الوظيفي لا يملك صلاحية اعتماد أو رفض ملفات KYC.
                </p>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Forensic Lightbox Modal */}
      {lightboxOpen && kycMedia && (
        <div className="fixed inset-0 z-50 bg-[#08101C]/92 backdrop-blur-md flex flex-col p-4 md:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/10 text-white">
            <div className="flex items-center gap-3">
              <span className="text-sm font-bold text-[#C6A66B]">
                مكبر التدقيق الجنائي – RUKN KYC
              </span>
              <span className="text-xs text-white/70">
                {compareSideBySide
                  ? 'عرض المقارنة المباشرة (السيلفي مقابل الهوية الأمامية)'
                  : activeDocMeta?.title}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => setCompareSideBySide(!compareSideBySide)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                  compareSideBySide
                    ? 'bg-[#C6A66B] text-[#172C46] border-[#C6A66B]'
                    : 'border-white/20 text-white hover:border-[#C6A66B]'
                }`}
              >
                <Columns className="w-3.5 h-3.5 inline ml-1" />
                مقارنة جنباً إلى جنب
              </button>

              {!compareSideBySide &&
                docCards.map((d) => (
                  <button
                    key={d.slot}
                    onClick={() => setActiveSlot(d.slot)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                      activeSlot === d.slot
                        ? 'bg-white text-[#172C46] border-white'
                        : 'border-white/20 text-white/80 hover:border-white/50'
                    }`}
                  >
                    {d.slot === 'selfie' ? 'السيلفي' : d.slot === 'front' ? 'الأمام' : 'الخلف'}
                  </button>
                ))}

              <button
                onClick={() => setLightboxOpen(false)}
                className="p-2 rounded-lg bg-white/10 hover:bg-red-600/80 text-white"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Image Stage */}
          <div className="flex-1 overflow-auto flex items-center justify-center py-6">
            {compareSideBySide ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 max-w-6xl w-full items-center">
                <div className="bg-black/40 border border-white/15 rounded-2xl p-4 text-center space-y-2">
                  <div className="text-xs font-bold text-[#C6A66B]">الصورة الشخصية الحية (Selfie)</div>
                  {isSafeDataImageUrl(kycMedia.selfieDataUrl) && (
                    <div className="overflow-auto max-h-[60vh] flex items-center justify-center">
                      <img
                        src={kycMedia.selfieDataUrl}
                        alt="Selfie"
                        style={{
                          transform: `scale(${zoom}) rotate(${rotation}deg)`,
                          filter: `brightness(${brightness}%) contrast(${contrast}%)`,
                        }}
                        className="max-h-[55vh] rounded-xl object-contain transition-transform"
                      />
                    </div>
                  )}
                </div>
                <div className="bg-black/40 border border-white/15 rounded-2xl p-4 text-center space-y-2">
                  <div className="text-xs font-bold text-[#C6A66B]">الهوية الوطنية (الأمام)</div>
                  {isSafeDataImageUrl(kycMedia.idFrontDataUrl) && (
                    <div className="overflow-auto max-h-[60vh] flex items-center justify-center">
                      <img
                        src={kycMedia.idFrontDataUrl}
                        alt="ID Front"
                        style={{
                          transform: `scale(${zoom}) rotate(${rotation}deg)`,
                          filter: `brightness(${brightness}%) contrast(${contrast}%)`,
                        }}
                        className="max-h-[55vh] rounded-xl object-contain transition-transform"
                      />
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="max-w-5xl max-h-[70vh] overflow-auto flex items-center justify-center p-4">
                {activeDocMeta && isSafeDataImageUrl(activeDocMeta.url) && (
                  <img
                    src={activeDocMeta.url}
                    alt={activeDocMeta.title}
                    style={{
                      transform: `scale(${zoom}) rotate(${rotation}deg)`,
                      filter: `brightness(${brightness}%) contrast(${contrast}%)`,
                    }}
                    className="max-h-[65vh] rounded-xl object-contain transition-transform"
                  />
                )}
              </div>
            )}
          </div>

          {/* Controls Bar */}
          <div className="flex flex-wrap items-center justify-center gap-4 pt-4 border-t border-white/10 text-white text-xs">
            <div className="flex items-center gap-2">
              <button
                onClick={() => setZoom((z) => Math.max(0.75, Number((z - 0.25).toFixed(2))))}
                className="p-2 rounded-lg bg-white/10 hover:bg-white/20"
                title="تصغير"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="font-mono-tabular w-12 text-center">{Math.round(zoom * 100)}%</span>
              <button
                onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                className="p-2 rounded-lg bg-white/10 hover:bg-white/20"
                title="تكبير"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
            </div>

            <button
              onClick={() => setRotation((r) => (r + 90) % 360)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20"
            >
              <RotateCw className="w-3.5 h-3.5 text-[#C6A66B]" />
              تدوير 90° ({rotation}°)
            </button>

            <label className="flex items-center gap-2">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#C6A66B]" />
              <span>الإضاءة</span>
              <input
                type="range"
                min={70}
                max={150}
                value={brightness}
                onChange={(e) => setBrightness(Number(e.target.value))}
                className="w-24 accent-[#C6A66B]"
              />
            </label>

            <label className="flex items-center gap-2">
              <span>التباين</span>
              <input
                type="range"
                min={80}
                max={180}
                value={contrast}
                onChange={(e) => setContrast(Number(e.target.value))}
                className="w-24 accent-[#C6A66B]"
              />
            </label>

            <button
              onClick={resetTransform}
              className="px-3 py-2 rounded-lg border border-white/20 hover:border-[#C6A66B]"
            >
              إعادة الضبط
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
